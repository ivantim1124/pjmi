import { ReadBudget } from './read-budget.js';
import { DurableObject } from 'cloudflare:workers';
import { History, overlaps, parseStroke, validBox, validId } from './history.js';

const MAX_SOCKETS = 110;
const SEATS = 10, TURN = 300000;
const MAX_MESSAGE = 24 * 1024;
const LIMITS = {
  overview: [8, 12], location: [5, 8], message: [80, 120], preview: [24, 32], commit: [10, 32],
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

const today = () => Math.floor((Date.now()+28800000)/86400000);
function address(value) {
  if (typeof value !== 'string') return null;
  const ip=value.trim();
  if (/^([0-9]{1,3}\.){3}[0-9]{1,3}$/.test(ip) && ip.split('.').every(n=>Number(n)<256))
    return ip.split('.').map(Number).join('.');
  if (ip.includes(':') && /^[a-fA-F0-9:.]{2,64}$/.test(ip)) {
    try { return new URL('https://['+ip+']/').hostname.slice(1,-1); } catch {}
  }
  return null;
}

export default {
  fetch(request, env) {
    const url = new URL(request.url);
    // Account read suspension. Expire automatically at the announced UTC reset.
    const until = Date.parse('2026-12-13T00:00:00Z');
    const remaining = until - Date.now();
    const suspended = url.hostname === 'whiteboard.pjmi.dpdns.org' && remaining > 0;
    if (suspended && url.pathname.startsWith('/admin/'))
      return new Response('Maintenance', {status:503, headers:{'Retry-After':String(Math.ceil(remaining/1000))}});
    if (url.pathname === '/admin/robot-reset') {
      if (request.method !== 'POST' || !env.ROBOT_ADMIN_KEY ||
          request.headers.get('Authorization') !== 'Bearer ' + env.ROBOT_ADMIN_KEY)
        return new Response(null,{status:403});
      return env.BOARD.get(env.BOARD.idFromName('public')).fetch(request);
    }
    if (url.pathname === '/admin/clear') {
      if (request.method !== 'POST' || !env.CLEAR_KEY ||
          request.headers.get('Authorization') !== 'Bearer ' + env.CLEAR_KEY)
        return new Response(null, {status:403});
      return env.BOARD.get(env.BOARD.idFromName('public')).fetch(request);
    }
    if (url.pathname !== '/ws') return env.ASSETS.fetch(request);
    if (request.method !== 'GET' || request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('WebSocket required', { status: 426, headers: { Upgrade: 'websocket' } });
    }
    const origin = request.headers.get('Origin');
    if (origin && origin !== url.origin) return new Response('Invalid origin', { status: 403 });
    if (suspended) {
      const [client, server] = Object.values(new WebSocketPair());
      server.accept();
      server.send(JSON.stringify({type:'maintenance',remaining}));
      server.close(4013,'Read quota');
      return new Response(null,{status:101, webSocket:client});
    }
    return env.BOARD.get(env.BOARD.idFromName('public')).fetch(request);
  },
};

// Bound the geometry sent for off-screen ink. Preserve both endpoints.
function miniature(seq, stroke) {
  const {points,kind,width,color,size,sticker}=stroke;
  if(kind==='hatch') {
    const pairs=[];
    for(let i=0;i<points.length;i+=2*Math.ceil(points.length/60)) pairs.push(points[i],points[i+1]);
    return {seq,kind,points:pairs,width,color};
  }
  if(kind==='swath') {
    const raw=atob(stroke.data), cols=Math.min(96,stroke.cols), rows=Math.min(3,stroke.rows);
    let data='';
    for(let y=0;y<rows;y++) for(let x=0;x<cols;x++){
      const i=2*(Math.floor((y+.5)*stroke.rows/rows)*stroke.cols+Math.floor((x+.5)*stroke.cols/cols));
      data+=raw.slice(i,i+2);
    }
    return {seq,kind,points,width,cols,rows,data:btoa(data)};
  }
  const n=Math.min(40,points.length);
  const path=points.length===n ? points : Array.from({length:n},(_,i)=>
    points[Math.round(i*(points.length-1)/(n-1))]);
  return {seq,kind,width,color,size,sticker,points:path};
}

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
    this.meter=new ReadBudget(ctx.storage);
    this.history = new History(this.meter);
    this.colors = this.meter.sql;
    this.colors.exec('CREATE TABLE IF NOT EXISTS colors (token TEXT PRIMARY KEY, color TEXT NOT NULL)');
    this.colors.exec('CREATE TABLE IF NOT EXISTS board_epoch (id INTEGER PRIMARY KEY, epoch INTEGER NOT NULL)');
    this.colors.exec('INSERT OR IGNORE INTO board_epoch VALUES (1,1)');
    this.epoch = this.colors.exec('SELECT epoch FROM board_epoch WHERE id=1').one().epoch;
    this.colors.exec('CREATE TABLE IF NOT EXISTS robot_usage (ip TEXT PRIMARY KEY, day INTEGER, used INTEGER)');
    this.colors.exec('CREATE TABLE IF NOT EXISTS robot_jobs (id TEXT PRIMARY KEY, ip TEXT, color TEXT, remaining INTEGER, expires INTEGER, epoch INTEGER)');
    this.colors.exec('CREATE INDEX IF NOT EXISTS usage_day ON robot_usage(day)');
    this.colors.exec('CREATE INDEX IF NOT EXISTS jobs_expiry ON robot_jobs(expires)');
    this.colors.exec('CREATE TABLE IF NOT EXISTS turns (visitor TEXT PRIMARY KEY, until_ms INTEGER)');
    this.jobs=new Map();
    this.usage=new Map();
    this.nextCleanup=0;
    this.waiting = new Map();
    this.sessions = new Map();
    this.previews = new Map();
    this.budgets = new Map();
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
    for (const ws of ctx.getWebSockets()) {
      if (ws.readyState !== WebSocket.OPEN) continue;
      const state = ws.deserializeAttachment() || sessionState();
      if (!state.visitor) { ws.close(4001,'Update required'); continue; }
      if (!state.until) { this.waiting.set(ws,state); continue; }
      this.sessions.set(ws, { state, budgets: new Map() });
      if (state.preview) this.previews.set(state.preview.id, ws);
    }
  }

  allowsJob(id,ip,color) {
    let job=this.jobs.get(id);
    if(!job) {
      job=this.colors.exec('SELECT ip,color,epoch,remaining,expires FROM robot_jobs WHERE id=?',id).toArray()[0];
      if(!job) return false;
      if(this.jobs.size>=128) this.jobs.delete(this.jobs.keys().next().value);
      this.jobs.set(id,job);
    }
    return job.ip===ip && job.epoch===this.epoch && job.remaining>0 &&
      job.expires>Date.now() && job.color.split(',').includes(color);
  }

  quota(ip) {
    const day=today();
    const entry=this.usage.get(ip);
    if(entry?.day===day) return entry.left;
    const left=10-(this.colors.exec('SELECT used FROM robot_usage WHERE ip=? AND day=?',ip,day).toArray()[0]?.used || 0);
    if(this.usage.size>=1024) this.usage.delete(this.usage.keys().next().value);
    this.usage.set(ip,{day,left});
    return left;
  }

  notifyQuota(ip,left=10) {
    if(ip) this.usage.set(ip,{day:today(),left});
    else this.usage.clear();
    for (const [ws,{state}] of this.sessions)
      if (!ip || state.ip===ip) send(ws,{type:'quota',left});
  }

  pause(ws) {
    send(ws,{type:'maintenance',reason:this.meter.level>=4?'reads':'entry',
      remaining:86400000-Date.now()%86400000});
    this.waiting.delete(ws);
    this.sessions.delete(ws);
    try { ws.close(4013,'Read budget'); } catch {}
  }

  protect() {
    const level=this.meter.level;
    if(level>=3) for(const ws of this.waiting.keys()) this.pause(ws);
    if(level>=4) {
      for(const ws of this.sessions.keys()) this.pause(ws);
      this.previews.clear();
    }
    return level;
  }

  async fetch(request) {
    const level=this.protect();
    if(level>=4 && request.method!=='GET') return new Response('Read budget',{status:503});
    if (request.method === 'POST' && new URL(request.url).pathname === '/admin/robot-reset') {
      const body=await request.json().catch(()=>null);
      if(this.protect()>=4) return new Response(null,{status:503});
      const ip=address(body?.ip);
      if (body?.scope==='all') this.colors.exec('DELETE FROM robot_usage WHERE day=?',today());
      else if (body?.scope==='ip' && ip) this.colors.exec('DELETE FROM robot_usage WHERE ip=? AND day=?',ip,today());
      else return new Response(null,{status:400});
      this.notifyQuota(body.scope==='all'?null:ip);
      return Response.json({ok:true});
    }
    if (request.method === 'POST' && new URL(request.url).pathname === '/admin/clear') {
      this.epoch = this.meter.transactionSync(() => {
        this.colors.exec('DELETE FROM bounds_blocks');
        this.colors.exec('DELETE FROM map_blocks');
        this.colors.exec('DELETE FROM tiles');
        this.colors.exec('DELETE FROM strokes');
        return this.colors.exec('UPDATE board_epoch SET epoch=epoch+1 WHERE id=1 RETURNING epoch').one().epoch;
      });
      this.history.reset();
      this.previews.clear();
      for (const [ws,{state}] of this.sessions) {
        state.preview = state.after = null;
        state.through = 0;
        ws.serializeAttachment(state);
        send(ws,{type:'epoch',epoch:this.epoch});
      }
      return Response.json({epoch:this.epoch,connections:this.sessions.size});
    }
    if (request.method !== 'GET') return new Response(null,{status:405});
    const visitor=new URL(request.url).searchParams.get('visitor');
    if (!visitor || !/^[a-f0-9]{32}$/.test(visitor)) return new Response('Reload board',{status:400});
    if (this.sessions.size+this.waiting.size >= MAX_SOCKETS) {
      return new Response('Board is busy', { status: 503, headers: { 'Retry-After': '5' } });
    }
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server);
    if(level>=3) {
      this.pause(server);
      return new Response(null,{status:101,webSocket:client});
    }
    const state = sessionState();
    state.ip=address(request.headers.get('CF-Connecting-IP')) || 'unknown';
    state.visitor=visitor;
    for (const {state:other} of this.sessions.values()) {
      if (other.visitor===visitor) {
        send(server,{type:'duplicate'});
        server.close(4003,'Already active');
        return new Response(null,{status:101,webSocket:client});
      }
    }
    for (const queued of this.waiting.values()) {
      if (queued.visitor===visitor) {
        send(server,{type:'duplicate'});
        server.close(4003,'Already waiting');
        return new Response(null,{status:101,webSocket:client});
      }
    }
    state.ticket=Math.max(Date.now(),...Array.from(this.waiting.values(),s=>s.ticket+1));
    server.serializeAttachment(state);
    this.waiting.set(server,state);
    this.balance();
    return new Response(null,{status:101,webSocket:client});
  }

  alarm() { this.scheduled=null; return this.balance(); }

  balance() {
    if(this.protect()>=4) return;
    const now=Date.now();
    for (const [ws,{state}] of this.sessions) {
      if (state.until>now) continue;
      send(ws,{type:'expired'});
      this.disconnect(ws,false);
      try { ws.close(4002,'Turn ended'); } catch {}
    }
    const queue=[...this.waiting].sort((a,b)=>a[1].ticket-b[1].ticket);
    let position=0;
    for(const [ws,state] of queue) {
      if(this.meter.level>=3) { this.pause(ws); continue; }
      if (ws.readyState!==WebSocket.OPEN) { this.waiting.delete(ws); continue; }
      if (this.sessions.size>=SEATS) {
        position++;
        if(state.position!==position) send(ws,{type:'waiting',position});
        state.position=position;
        continue;
      }
      this.waiting.delete(ws);
      if(now>=this.nextCleanup) {
        this.colors.exec('DELETE FROM turns WHERE until_ms<=?',now);
        this.nextCleanup=now+60000;
      }
      const added=this.colors.exec(`INSERT INTO turns VALUES (?,?)
        ON CONFLICT(visitor) DO UPDATE SET until_ms=excluded.until_ms
        WHERE turns.until_ms<=? RETURNING until_ms`,state.visitor,now+TURN,now).toArray()[0];
      state.until=added?.until_ms ?? this.colors.exec('SELECT until_ms FROM turns WHERE visitor=?',state.visitor).one().until_ms;
      ws.serializeAttachment(state);
      this.sessions.set(ws,{state,budgets:new Map()});
      send(ws,{type:'admitted',remaining:state.until-now});
      send(ws,{type:'quota',left:this.quota(state.ip)});
      send(ws,{type:'epoch',epoch:this.epoch});
      for(const [peer,session] of this.sessions)
        if(peer!==ws && session.state.location) send(ws,session.state.location);
    }
    this.presence();
    const next=Math.min(...Array.from(this.sessions.values(),s=>s.state.until));
    if (Number.isFinite(next) && next!==this.scheduled) {
      this.scheduled=next;
      return this.ctx.storage.setAlarm(next).catch(error=>{ this.scheduled=null; throw error; });
    }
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
    if(this.protect()>=4) return;
    try { return this.handleMessage(ws,raw); }
    finally { this.protect(); }
  }

  handleMessage(ws, raw) {
    const session = this.sessions.get(ws);
    if (!session) return;
    if (session.state.until<=Date.now()) return this.balance();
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
    if (msg.type==='overview') {
      if (msg.epoch!==this.epoch || !Number.isSafeInteger(msg.after) || msg.after<0) return;
      if (!consume(budgets,'overview')) {
        send(ws,{type:'overview',marks:[],more:true});
        return;
      }
      send(ws,{type:'overview',...this.history.overview(msg.after,miniature,this.meter.level>=1)});
      return;
    }
    if (msg.type==='quota') {
      send(ws,{type:'quota',left:this.quota(state.ip || 'unknown')});
      return;
    }
    if (msg.type==='robot') {
      if(this.meter.level>=2) {
        send(ws,{type:'robot',paused:true});
        return;
      }
      const ip=state.ip || 'unknown', day=today();
      const raster=msg.palette==='rgb565';
      const palette=raster?['#000000']:msg.palette ?? [msg.color];
      if (!state.color || msg.epoch!==this.epoch || !Array.isArray(palette) ||
          !palette.length || palette.length>32 ||
          !palette.every(c=>typeof c==='string' && /^#[a-f0-9]{6}$/.test(c)) ||
          !Number.isInteger(msg.count) || msg.count<1 || msg.count>240 || !this.quota(ip)) {
        send(ws,{type:'robot',left:this.quota(ip)});
        return;
      }
      const job=crypto.randomUUID();
      const left=this.meter.transactionSync(()=>{
        this.colors.exec('DELETE FROM robot_usage WHERE day<?',day);
        this.colors.exec('DELETE FROM robot_jobs WHERE expires<?',Date.now());
        const {used}=this.colors.exec('INSERT INTO robot_usage VALUES (?,?,1) ON CONFLICT(ip) DO UPDATE SET used=used+1 RETURNING used',ip,day).one();
        this.colors.exec('INSERT INTO robot_jobs VALUES (?,?,?,?,?,?)',job,ip,raster?'rgb565':palette.join(','),msg.count,Date.now()+600000,this.epoch);
        return 10-used;
      });
      this.notifyQuota(ip,left);
      send(ws,{type:'robot',job,left});
      return;
    }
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
    if ((msg.epoch ?? 1) !== this.epoch) {
      send(ws,{type:'epoch',epoch:this.epoch});
      if (msg.type === 'commit') send(ws,{type:'error',code:'invalid',id});
      return;
    }
    const parsed = parseStroke(msg.stroke);
    const robot = msg.job != null;
    const raster=parsed?.stroke.kind==='swath';
    const allowed = robot && parsed && (raster ? msg.type==='commit' : !parsed.stroke.kind || parsed.stroke.kind==='hatch') && validId(msg.job) &&
      this.allowsJob(msg.job,state.ip || 'unknown',raster?'rgb565':parsed.stroke.color);
    if (!parsed || (robot ? !allowed : raster || parsed.stroke.kind==='hatch' || !state.color || parsed.stroke.color !== state.color)) {
      send(ws, { type: 'error', code: 'invalid', id });
      return;
    }
    const { stroke, box } = parsed;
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
      if (robot && !result.duplicate) {
        this.colors.exec('UPDATE robot_jobs SET remaining=remaining-1 WHERE id=?',msg.job);
        this.jobs.get(msg.job).remaining--;
      }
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
    if (!result.duplicate) {
      this.publish(ws, box, { type: 'commit', stroke: { ...stroke, seq: result.seq } });
      const update=JSON.stringify({type:'mapInk',mark:miniature(result.seq,stroke)});
      for (const peer of this.sessions.keys()) send(peer,update);
    }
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
      state.cached = state.after===null && msg.reuse===state.request && overlaps(state.box,msg.box)
        ? state.box : null;
      state.box = msg.box;
      state.request = request;
      state.after = 0;
      state.through = this.history.latest();
    }
    const page = this.history.page(state.box, state.after, state.through, state.cached);
    state.after = page.after;
    ws.serializeAttachment(state);
    send(ws, { type: 'page', request, ...page });
  }

  disconnect(ws,refill=true) {
    if (this.waiting.delete(ws)) return this.balance();
    if (!this.sessions.has(ws)) return;
    const session = this.sessions.get(ws);
    // After hibernation the runtime may already have removed the closing
    // socket from getWebSockets(). Remaining peers still need the updated count.
    const state = session?.state ?? ws.deserializeAttachment();
    if (state) this.clearPreview(ws, state);
    this.sessions.delete(ws);
    if (state?.location) for (const peer of this.sessions.keys()) send(peer, {type:'location',id:state.location.id});
    if (refill) return this.balance();
  }

  webSocketClose(ws) {
    this.disconnect(ws);
  }

  webSocketError(ws) {
    this.disconnect(ws);
    try { ws.close(1011, 'Connection lost'); } catch { /* Already closed. */ }
  }
}
