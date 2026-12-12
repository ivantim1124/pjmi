import { DurableObject } from 'cloudflare:workers';
import { History, overlaps, parseStroke, validBox, validId } from './history.js';

const MAX_SOCKETS = 512;
const MAX_MESSAGE = 24 * 1024;
const LIMITS = {
  location: [5, 8], message: [80, 120], preview: [24, 32], commit: [10, 32],
  view: [6, 12], more: [20, 40], allCommits: [80, 120],
};

function consume(buckets, name) {
  const [rate, capacity] = LIMITS[name];
  const now = Date.now();
  const previous = buckets.get(name);
  const available = previous
    ? Math.min(capacity, previous.tokens + Math.max(0, now - previous.at) * rate / 1000)
    : capacity;
  if (available < 1) return false;
  buckets.set(name, { tokens: available - 1, at: now });
  return true;
}

export default {
  fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname !== '/ws') return env.ASSETS.fetch(request);
    if (request.method !== 'GET' || request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('WebSocket required', { status: 426, headers: { Upgrade: 'websocket' } });
    }
    const origin = request.headers.get('Origin');
    if (origin && origin !== url.origin) return new Response('Invalid origin', { status: 403 });
    return env.BOARD.get(env.BOARD.idFromName('public')).fetch(request);
  },
};

function sessionState() {
  return { box: null, request: -1, after: null, through: 0, preview: null };
}

function send(ws, message) {
  try {
    ws.send(typeof message === 'string' ? message : JSON.stringify(message));
  } catch {
    // A peer may have disconnected before its close event reaches this object.
  }
}

export class Whiteboard extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.history = new History(ctx.storage);
    this.colors = ctx.storage.sql;
    this.colors.exec('CREATE TABLE IF NOT EXISTS colors (token TEXT PRIMARY KEY, color TEXT NOT NULL)');
    this.sessions = new Map();
    this.previews = new Map();
    this.budgets = new Map();
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
    for (const ws of ctx.getWebSockets()) {
      if (ws.readyState !== WebSocket.OPEN) continue;
      const state = ws.deserializeAttachment() || sessionState();
      this.sessions.set(ws, { state, budgets: new Map() });
      if (state.preview) this.previews.set(state.preview.id, ws);
    }
  }

  fetch() {
    if (this.sessions.size >= MAX_SOCKETS) {
      return new Response('Board is busy', { status: 503, headers: { 'Retry-After': '5' } });
    }
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server);
    const state = sessionState();
    server.serializeAttachment(state);
    this.sessions.set(server, { state, budgets: new Map() });
    this.presence();
    for (const [peer, session] of this.sessions) {
      if (peer !== server && session.state.location) send(server, session.state.location);
    }
    return new Response(null, { status: 101, webSocket: client });
  }

  presence() {
    const body = JSON.stringify({ type: 'presence', count: this.sessions.size });
    for (const ws of this.sessions.keys()) send(ws, body);
  }

  publish(sender, box, message) {
    const body = JSON.stringify(message);
    for (const [peer, session] of this.sessions) {
      if (sender !== peer && overlaps(session.state.box, box)) send(peer, body);
    }
  }

  clearPreview(ws, state, announce = true) {
    if (!state.preview) return;
    const { id, box } = state.preview;
    if (announce) this.publish(ws, box, { type: 'cancel', id });
    if (this.previews.get(id) === ws) this.previews.delete(id);
    state.preview = null;
  }

  webSocketMessage(ws, raw) {
    const session = this.sessions.get(ws);
    if (!session) return;
    if (typeof raw !== 'string' || raw.length > MAX_MESSAGE) {
      ws.close(1009, 'Message too large');
      return;
    }
    if (!consume(session.budgets, 'message')) {
      ws.close(1008, 'Too many messages');
      return;
    }
    let msg;
    try { msg = JSON.parse(raw); } catch { /* Handled below. */ }
    if (!msg || typeof msg !== 'object') {
      send(ws, { type: 'error', code: 'invalid' });
      return;
    }
    const { state, budgets } = session;
    if (msg.type === 'identity' && !state.color && /^[a-f0-9]{32}$/.test(msg.token)
      && /^#[a-f0-9]{6}$/.test(msg.color)) {
      this.colors.exec('INSERT OR IGNORE INTO colors VALUES (?,?)', msg.token, msg.color);
      state.color = this.colors.exec('SELECT color FROM colors WHERE token=?', msg.token).one().color;
      ws.serializeAttachment(state);
      send(ws, {type:'color', color:state.color});
      return;
    }
    if (msg.type === 'location') {
      if (!consume(budgets,'location') || !validBox(msg.box)) return;
      state.location = {type:'location', id:state.location?.id || crypto.randomUUID(), box:msg.box, color:state.color};
      ws.serializeAttachment(state);
      for (const peer of this.sessions.keys()) if (peer !== ws) send(peer, state.location);
      return;
    }
    if (msg.type === 'view' || msg.type === 'more') {
      this.readPage(ws, session, msg);
      return;
    }
    if (msg.type === 'cancel' && validId(msg.id)) {
      if (state.preview?.id === msg.id) {
        this.clearPreview(ws, state);
        ws.serializeAttachment(state);
      }
      return;
    }
    if (msg.type !== 'preview' && msg.type !== 'commit') {
      send(ws, { type: 'error', code: 'invalid' });
      return;
    }
    const id = validId(msg.stroke?.id) ? msg.stroke.id : undefined;
    if (!consume(budgets, msg.type) || (msg.type === 'commit' && !consume(this.budgets, 'allCommits'))) {
      if (msg.type === 'commit') send(ws, { type: 'error', code: 'busy', id });
      return;
    }
    const parsed = parseStroke(msg.stroke);
    if (!parsed || (state.color && parsed.stroke.color !== state.color)) {
      send(ws, { type: 'error', code: 'invalid', id });
      return;
    }
    const { stroke, box } = parsed;
    // Already-open legacy tabs have no identity handshake.
    if (!state.color) {
      state.color = stroke.color;
      ws.serializeAttachment(state);
    }
    const owner = this.previews.get(id);
    if (owner && owner !== ws) {
      send(ws, { type: 'error', code: 'busy', id });
      return;
    }
    if (msg.type === 'preview') {
      if (state.preview?.id !== id) this.clearPreview(ws, state);
      const previousBox = state.preview?.box;
      this.previews.set(id, ws);
      state.preview = { id, box };
      ws.serializeAttachment(state);
      if (previousBox) {
        for (const [peer, session] of this.sessions) {
          if (peer !== ws && overlaps(session.state.box, previousBox) && !overlaps(session.state.box, box))
            send(peer, { type:'cancel', id });
        }
      }
      this.publish(ws, box, { type: 'preview', stroke });
      return;
    }
    let result;
    try {
      result = this.history.store(stroke, box);
    } catch (error) {
      console.error('Could not persist whiteboard stroke', error?.name);
      send(ws, { type: 'error', code: 'busy', id });
      return;
    }
    if (state.preview?.id === id) {
      this.clearPreview(ws, state, result.duplicate);
      ws.serializeAttachment(state);
    }
    if (result.conflict) {
      send(ws, { type: 'error', code: 'conflict', id });
      return;
    }
    if (!result.duplicate) this.publish(ws, box, { type: 'commit', stroke: { ...stroke, seq: result.seq } });
    send(ws, { type: 'ack', id, seq: result.seq });
  }

  readPage(ws, { state, budgets }, msg) {
    const request = msg.request;
    if (!Number.isSafeInteger(request) || request < 0) {
      send(ws, { type: 'error', code: 'invalid' });
      return;
    }
    if (msg.type === 'more' && (request !== state.request || state.after === null || msg.after !== state.after)) return;
    if (msg.type === 'view' && (!validBox(msg.box) || request < state.request)) {
      send(ws, { type: 'error', code: 'invalid', request });
      return;
    }
    if (!consume(budgets, msg.type)) {
      send(ws, { type: 'error', code: 'busy', request, after: msg.after });
      return;
    }
    if (msg.type === 'view') {
      state.box = msg.box;
      state.request = request;
      state.after = 0;
      state.through = this.history.latest();
    }
    const page = this.history.page(state.box, state.after, state.through);
    state.after = page.after;
    ws.serializeAttachment(state);
    send(ws, { type: 'page', request, ...page });
  }

  disconnect(ws) {
    const session = this.sessions.get(ws);
    // After hibernation the runtime may already have removed the closing
    // socket from getWebSockets(). Remaining peers still need the updated count.
    const state = session?.state ?? ws.deserializeAttachment();
    if (state) this.clearPreview(ws, state);
    this.sessions.delete(ws);
    if (state?.location) for (const peer of this.sessions.keys()) send(peer, {type:'location',id:state.location.id});
    this.presence();
  }

  webSocketClose(ws) {
    this.disconnect(ws);
  }

  webSocketError(ws) {
    this.disconnect(ws);
    try { ws.close(1011, 'Connection lost'); } catch { /* Already closed. */ }
  }
}
