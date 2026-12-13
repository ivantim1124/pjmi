import { Activity } from './activity.js';
import { packInk, unpackInk } from '../public/ink-codec.js';
import { Tiles, serveTile } from './tiles.js';
import { ReadBudget } from './read-budget.js';
import { DurableObject } from 'cloudflare:workers';
import { History, overlaps, parseStroke, validBox, validId } from './history.js';

const robotAllowance=()=>30000+Math.floor((Date.now()%86400000)*30000/86400000);
const MAX_SOCKETS = 110;
const SEATS = 10, TURN = 300000;
const MAX_MESSAGE = 24 * 1024;
const LIMITS = {
  sample:[1,3], tile: [16,32], overview: [8, 12], location: [5, 8], message: [80, 120], preview: [24, 32], commit: [10, 32],
  view: [6, 12], more: [20, 40], allCommits: [80, 120],
};

function consume(buckets, name, count=1) {
  const [rate, capacity] = LIMITS[name];
  const now = Date.now();
  const previous = buckets.get(name);
  const available = previous
    ? Math.min(capacity, previous.tokens + Math.max(0, now - previous.at) * rate / 1000)
    : capacity;
  if (available < count) return false;
  buckets.set(name, { tokens: available - count, at: now });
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
  async scheduled(event,env) {
    const room=env.BOARD.get(env.BOARD.idFromName('public'));
    const response=await room.fetch('https://internal/daily',{method:'POST'});
    if(!response.ok) throw new Error('Daily canvas rollover failed');
  },
  fetch(request, env, ctx) {
    const url = new URL(request.url);
    if(url.pathname.startsWith('/tiles/')) return serveTile(request,env,ctx);
    if (url.pathname === '/admin/robot-reset' || url.pathname === '/admin/usage' || url.pathname === '/admin/lock' || url.pathname === '/admin/clear') {
      if (request.method !== 'POST' || !env.ROBOT_ADMIN_KEY ||
          request.headers.get('Authorization') !== 'Bearer ' + env.ROBOT_ADMIN_KEY)
        return new Response(null,{status:403});
      return env.BOARD.get(env.BOARD.idFromName('public')).fetch(request);
    }
    if (url.pathname !== '/ws') return env.ASSETS.fetch(request);
    if (request.method !== 'GET' || request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('WebSocket required', { status: 426, headers: { Upgrade: 'websocket' } });
    }
    const origin = request.headers.get('Origin');
    if (origin && origin !== url.origin) return new Response('Invalid origin', { status: 403 });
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
    this.tiles=new Tiles();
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
    this.activity=new Activity(this.meter,this.history);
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
    this.activity.reconcile(this.sessions);
  }

  allowsJob(id,ip,color,replay=false) {
    let job=this.jobs.get(id);
    if(!job) {
      job=this.colors.exec('SELECT ip,color,epoch,remaining,expires FROM robot_jobs WHERE id=?',id).toArray()[0];
      if(!job) return false;
      if(this.jobs.size>=128) this.jobs.delete(this.jobs.keys().next().value);
      if(id.startsWith('b_')) job.index=this.history.robotIndex(id);
      this.jobs.set(id,job);
    }
    return job.ip===ip && job.epoch===this.epoch && (replay || job.remaining>0) &&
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
    send(ws,{type:'maintenance',reason:this.meter.reason || (this.activity.manual?'manual':'entry'),reset:(this.meter.day+1)*86400000,
      remaining:this.activity.manual && !this.meter.reason?120000:86400000-Date.now()%86400000});
    this.waiting.delete(ws);
    this.sessions.delete(ws);
    try { ws.close(4013,'Daily budget'); } catch {}
  }

  clearCanvas(day,kind) {
    const cleared={day,kind,at:Date.now()};
    this.epoch=this.meter.transactionSync(()=>{
      for(const table of ['stroke_packs','map_packs','bounds_blocks','map_blocks','tiles','strokes'])
        this.colors.exec('DELETE FROM '+table);
      this.colors.exec('INSERT OR REPLACE INTO board_settings VALUES(3,?)',JSON.stringify(cleared));
      return this.colors.exec('UPDATE board_epoch SET epoch=epoch+1 WHERE id=1 RETURNING epoch').one().epoch;
    });
    this.activity.lastClear=cleared;
    this.tiles=new Tiles();
    const stats=this.history.stats;
    this.history.reset();
    this.history.stats=stats;
    this.jobs.clear();
    this.previews.clear();
    for(const [ws,session] of this.sessions) {
      const {state}=session;
      session.tileIds=null;
      state.preview=state.after=state.cached=null;
      state.through=0;
      try { ws.serializeAttachment(state); } catch { /* closing socket */ }
      send(ws,{type:'epoch',epoch:this.epoch});
    }
  }

  protect() {
    this.meter.roll();
    // The cron and the first event after midnight share one atomic day marker.
    // Preserve the existing canvas on rollout. First reset is Dec 14, 08:00 TW.
    const previous=this.activity.lastClear?.day ?? Math.floor(Date.UTC(2026,11,13)/86400000);
    if(this.meter.day>previous) this.clearCanvas(this.meter.day,'daily');
    if(this.activity.data.day!==this.meter.day) this.activity.reconcile(this.sessions);
    this.activity.record();
    const level=this.activity.manual?4:this.meter.level;
    if(level>=3) for(const ws of this.waiting.keys()) this.pause(ws);
    if(level>=4) {
      for(const ws of this.sessions.keys()) this.pause(ws);
      this.previews.clear();
    }
    return level;
  }

  async fetch(request) {
    try { return await this.respond(request); }
    finally { this.protect(); }
  }

  async respond(request) {
    const path=new URL(request.url).pathname;
    if(path==='/admin/lock') {
      const body=await request.json().catch(()=>null);
      if(typeof body?.locked!=='boolean') return new Response(null,{status:400});
      this.activity.lock(body.locked);
      this.activity.record(true);
    }
    const level=this.protect();
    if(path==='/daily' && request.method==='POST') return new Response(null,{status:204});
    if(path==='/admin/clear' && request.method==='POST' && !this.meter.reason) {
      this.clearCanvas(this.meter.day,'manual');
      return Response.json({epoch:this.epoch,connections:this.sessions.size},{headers:{'Cache-Control':'no-store'}});
    }
    if(path==='/admin/usage' || path==='/admin/lock') {
      const {used,written,day}=this.meter;
      return Response.json({used,written,level,allowance:robotAllowance(),reason:this.meter.reason,reset:(day+1)*86400000,
        lastClear:this.activity.lastClear,...this.activity.report(),online:this.sessions.size,waiting:this.waiting.size},
        {headers:{'Cache-Control':'no-store'}});
    }
    if(level>=4 && path!=='/ws') return new Response('Daily budget',{status:503,
      headers:{'Cache-Control':'no-store','Retry-After':String(Math.ceil(((this.meter.day+1)*86400000-Date.now())/1000))}});
    if(path.startsWith('/tiles/')) {
      const [, ,id,after]=path.split('/');
      const visitor=request.headers.get('X-Board-Visitor');
      const session=[...this.sessions.values()].find(s=>s.state.visitor===visitor);
      if(level>=4 || !session || session.state.until<=Date.now() ||
         !session.tileIds?.has(id) || !consume(session.budgets,'tile'))
        return new Response(null,{status:403});
      const body=this.tiles.page(session.tileIds.get(id),Number(after),this.history,this.meter,request.headers.get('X-Board-Delta')==='1');
      this.protect();
      if(!body) return new Response(null,{status:409});
      return new Response(body,{headers:{'Content-Type':'application/json','Cache-Control':'public, max-age=300'}});
    }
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
    state.batch=new URL(request.url).searchParams.get('batch')==='1';
    state.packed=new URL(request.url).searchParams.get('packed')==='1';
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
      if(this.meter.level>=4) { this.pause(ws); this.protect(); return; }
      ws.serializeAttachment(state);
      this.sessions.set(ws,{state,budgets:new Map()});

      send(ws,{type:'admitted',batch:true,packedPreview:true,remaining:state.until-now});
      send(ws,{type:'quota',left:this.quota(state.ip)});
      send(ws,{type:'epoch',epoch:this.epoch});
      for(const [peer,session] of this.sessions)
        if(peer!==ws && session.state.location) send(ws,session.state.location);
    }
    this.activity.reconcile(this.sessions);
    if(this.protect()>=4) return;
    this.presence();
    const next=Math.min(...Array.from(this.sessions.values(),s=>s.state.until));
    if (Number.isFinite(next) && next!==this.scheduled) {
      this.scheduled=next;
      this.meter.alarmWrite();
      if(this.protect()>=4) return;
      return this.ctx.storage.setAlarm(next).catch(error=>{ this.scheduled=null; throw error; });
    }
  }

  presence() {
    const body = JSON.stringify({ type: 'presence', count: this.sessions.size });
    for (const ws of this.sessions.keys()) send(ws, body);
  }

  publish(sender, box, message) {
    let body,compact;
    for (const [peer, session] of this.sessions) {
      if(sender===peer || !overlaps(session.state.box,box)) continue;
      if(session.state.packed && message.type==='preview') {
        compact??=JSON.stringify({type:'preview',stroke:packInk(message.stroke)});
        send(peer,compact);
      } else send(peer,body??=JSON.stringify(message));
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
    if (typeof raw !== 'string' || raw.length > 192*1024) {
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
    if(raw.length>96*1024 && !(msg.type==='commits' && validId(msg.job) && msg.job.startsWith('b_'))) {
      ws.close(1009,'Message too large'); return;
    }
    if(msg.type==='cacheSample') {
      if(!consume(budgets,'sample')) return;
      this.activity.sample(msg);
      return;
    }
    const commitLimit=validId(msg.job)?72*1024:MAX_MESSAGE;
    if(msg.type==='commits') {
      if(!Array.isArray(msg.strokes) || msg.strokes.length<2 || msg.strokes.length>8 ||
         msg.strokes.some(stroke=>JSON.stringify(stroke).length>commitLimit-128)) {
        send(ws,{type:'split'});
        return;
      }
      return this.commitGroup(ws,state,budgets,msg,msg.strokes);
    }
    if(raw.length>(msg.type==='commit'?commitLimit:MAX_MESSAGE)) { ws.close(1009,'Message too large'); return; }
    if (msg.type==='overview') {
      if (msg.epoch!==this.epoch || !Number.isSafeInteger(msg.after) || msg.after<0) return;
      if (!consume(budgets,'overview')) {
        send(ws,{type:'overview',marks:[],more:true});
        return;
      }
      const page=this.history.overview(msg.after,miniature,this.meter.level>=1);
      if(msg.packed===true) page.marks=page.marks.map(packInk);
      send(ws,{type:'overview',...page});
      return;
    }
    if (msg.type==='quota') {
      send(ws,{type:'quota',left:this.quota(state.ip || 'unknown')});
      return;
    }
    if (msg.type==='robot') {
      // Pace admissions across the quota day, leaving the last 30k for hand ink.
      const allowance=robotAllowance();
      if(this.meter.level>=2 || this.meter.written>=allowance) {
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
      const job=(msg.grouped===true?'b_':'')+crypto.randomUUID();
      const prior=this.meter.written;
      const left=this.meter.transactionSync(()=>{
        this.colors.exec('DELETE FROM robot_usage WHERE day<?',day);
        this.colors.exec('DELETE FROM robot_jobs WHERE expires<?',Date.now());
        const {used}=this.colors.exec('INSERT INTO robot_usage VALUES (?,?,1) ON CONFLICT(ip) DO UPDATE SET used=used+1 RETURNING used',ip,day).one();
        this.colors.exec('INSERT INTO robot_jobs VALUES (?,?,?,?,?,?)',job,ip,raster?'rgb565':palette.join(','),msg.count,Date.now()+600000,this.epoch);
        return 10-used;
      });
      this.activity.data.robotWrites+=Math.max(0,this.meter.written-prior);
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
      return this.readPage(ws, session, msg);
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
    if(msg.type==='commit') return this.commitGroup(ws,state,budgets,msg,[msg.stroke]);
    const id = validId(msg.stroke?.id) ? msg.stroke.id : undefined;
    if(!consume(budgets,'preview') || (msg.epoch ?? 1)!==this.epoch) return;
    if(msg.stroke?.deltas!==undefined) {
      const d=msg.stroke.deltas;
      if(!Array.isArray(d) || d.length%2 || d.length>2400 || !d.every(Number.isSafeInteger)) return;
      msg.stroke=unpackInk(msg.stroke);
    }
    const parsed=this.authorize(state,msg,msg.stroke);
    if(!parsed) return;
    const { stroke, box } = parsed;
    const owner = this.previews.get(id);
    if (owner && owner !== ws) {
      send(ws, { type: 'error', code: 'busy', id });
      return;
    }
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
  }

  authorize(state,msg,input) {
    if(msg.job && typeof msg.job!=='string') return null;
    if(typeof msg.job==='string' && msg.job.startsWith('b_')) {
      if(typeof input?.id!=='string' || !input.id.startsWith(msg.job+'_') ||
         !/^[0-9]{1,3}$/.test(input.id.slice(msg.job.length+1))) return null;
    } else if(typeof input?.id==='string' && input.id.startsWith('b_')) return null;
    const parsed=parseStroke(input);
    if(!parsed) return null;
    const {kind,color}=parsed.stroke;
    if(msg.job==null) return kind!=='swath' && kind!=='hatch' && state.color===color ? parsed:null;
    const raster=kind==='swath';
    if(!validId(msg.job) || (raster ? msg.type==='preview' : kind && kind!=='hatch')) return null;
    return this.allowsJob(msg.job,state.ip || 'unknown',raster?'rgb565':color,msg.type!=='preview') ? parsed:null;
  }

  commitGroup(ws,state,budgets,msg,strokes) {
    const count=strokes.length;
    const id=strokes[0]?.id;
    const reject=()=>send(ws,count>1?{type:'split'}:{type:'error',code:'invalid',id});
    const busy=()=>send(ws,{type:'error',code:'busy',id:strokes.at(-1)?.id});
    if(!consume(budgets,'commit',count) || !consume(this.budgets,'allCommits',count)) return busy();
    if((msg.epoch??1)!==this.epoch) {
      send(ws,{type:'epoch',epoch:this.epoch});
      return reject();
    }
    const items=strokes.map(input=>this.authorize(state,msg,input));
    if(items.some(item=>!item) || new Set(strokes.map(s=>s.id)).size!==count) return reject();
    if(strokes.some(s=>this.previews.has(s.id) && this.previews.get(s.id)!==ws)) return busy();

    const job=msg.job!=null ? this.jobs.get(msg.job):null;
    const exhausted=new Error('Job exhausted');
    let results,charged=0;
    const before=this.meter.written;
    try {
      results=job?.index
        ? this.history.storeRobot(items,msg.job,job.index,job.remaining,exhausted)
        : this.history.storeMany(items,job ? n=>{
        if(n>job.remaining) throw exhausted;
        this.colors.exec('UPDATE robot_jobs SET remaining=remaining-? WHERE id=?',n,msg.job);
        charged=n;
      }:null);
    } catch(error) {
      if(error===exhausted) return reject();
      console.error('Could not persist whiteboard strokes',error?.name);
      return busy();
    }
    if(job) {
      job.remaining-=charged;
      this.activity.data.robotWrites+=Math.max(0,this.meter.written-before);
    }
    const updates=[],replies=[];
    items.forEach(({stroke,box},i)=>{
      const {seq,duplicate,conflict}=results[i];
      const id=stroke.id;
      if(state.preview?.id===id) {
        this.clearPreview(ws,state,duplicate);
        ws.serializeAttachment(state);
      }
      if(!duplicate) this.tiles.invalidate(box);
      if(!duplicate) updates.push({box,stroke:{...stroke,seq},mark:miniature(seq,stroke)});
      replies.push(conflict?{type:'error',code:'conflict',id}:{type:'ack',id,seq});
    });
    for(const [peer,session] of this.sessions) {
      const messages=[];
      for(const {box,stroke,mark} of updates) {
        if(peer!==ws && overlaps(session.state.box,box)) messages.push({type:'commit',stroke});
        messages.push({type:'mapInk',mark});
      }
      if(peer===ws) messages.push(...replies);
      if(session.state.batch && messages.length>1) send(peer,{type:'bundle',messages});
      else for(const message of messages) send(peer,message);
    }
  }

  async readPage(ws, session, msg) {
    const {state,budgets}=session;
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
      session.tileIds=null;
      if(msg.tiles===true) {
        state.after=null;
        state.cached=null;
        const lod=[1,2].includes(msg.lod)?msg.lod:0;
        const local=this.tiles.manifest(state.box,state.through,lod,msg.packed===true);
        const epoch=this.epoch;
        ws.serializeAttachment(state);
        const tiles=await this.tiles.describe(local,this.ctx.id.toString(),epoch);
        if(state.request!==request || this.epoch!==epoch || !this.sessions.has(ws)) return;
        session.tileIds=new Map(tiles.map(({id},i)=>[id,local[i]]));
        send(ws,{type:'tiles',request,epoch,ids:tiles.map(t=>t.id),tiles});
        return;
      }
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
    if(!this.sessions.size) this.activity.record(true);
    if (state?.location) for (const peer of this.sessions.keys()) send(peer, {type:'location',id:state.location.id});
    if (refill) return this.balance();
  }

  webSocketClose(ws) {
    this.disconnect(ws);
    try { ws.close(1000,'Closed'); } catch {}
  }

  webSocketError(ws) {
    this.disconnect(ws);
    try { ws.close(1011, 'Connection lost'); } catch { /* Already closed. */ }
  }
}
