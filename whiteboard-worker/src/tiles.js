import { packInk } from '../public/ink-codec.js';
import { detail } from './detail.js';
import { overlaps } from './history.js';

// Immutable, unguessable snapshot handles. Keep old handles available to
// readers already paging while a live commit creates a new tile version.
export class Tiles {
  constructor() {
    this.current=new Map();
    this.versions=new Map();
    this.pages=new Map();
    this.bytes=0;
  }

  manifest(box,through,lod=0,packed=false) {
    if(!through) return [];
    let size=1024;
    while(Math.max(box[2]-box[0],box[3]-box[1])>size*2) size*=2;
    const ids=[];
    for(let x=Math.floor(box[0]/size); x<=Math.floor(box[2]/size); x++) {
      for(let y=Math.floor(box[1]/size); y<=Math.floor(box[3]/size); y++) {
        const key=(packed?'p/':'')+[lod,size,x,y].join('/');
        let id=this.current.get(key);
        if(!id) {
          id=crypto.randomUUID();
          const bounds=[x*size,y*size,(x+1)*size,(y+1)*size];
          this.current.set(key,id);
          this.versions.set(id,{key,lod,packed,box:bounds,through,cursors:new Set([0])});
          if(this.versions.size>512) {
            const [old,tile]=this.versions.entries().next().value;
            this.versions.delete(old);
            if(this.current.get(tile.key)===old) this.current.delete(tile.key);
          }
        }
        ids.push(id);
      }
    }
    return ids;
  }

  // Reconstruct the same public version from durable state after hibernation.
  // The salted handle is never derived from a visitor or a client-supplied key.
  async describe(ids,namespace,epoch) {
    return Promise.all(ids.map(async local=>{
      const tile=this.versions.get(local);
      const {key,through}=tile;
      const source=['v2',namespace,epoch,key,through].join(':');
      tile.digest ??= crypto.subtle.digest('SHA-256',new TextEncoder().encode(source))
        .then(bytes=>Array.from(new Uint8Array(bytes,0,18),n=>n.toString(16).padStart(2,'0')).join(''));
      return {id:await tile.digest,key,through};
    }));
  }

  invalidate(box) {
    for(const [key,id] of this.current)
      if(overlaps(this.versions.get(id).box,box)) this.current.delete(key);
  }

  page(id,after,history,meter,delta=false) {
    const tile=this.versions.get(id);
    if(!tile || (!tile.cursors.has(after) &&
      !(delta && after>0 && after<tile.through && tile.through-after<=2048))) return null;
    const key=id+'/'+after;
    if(this.pages.has(key)) return this.pages.get(key);
    const strokes=[];
    let next=after, length=0;
    for(let i=0;i<6 && next!==null && length<196608;i++) {
      if(meter.level>=4) return null;
      const page=history.page(tile.box,next,tile.through,null);
      for(const stroke of page.strokes) {
        const view=detail(stroke,tile.lod);
        const item=JSON.stringify(tile.packed?packInk(view):view);
        length+=item.length;
        strokes.push(item);
      }
      next=page.after;
    }
    if(next!==null) tile.cursors.add(next);
    const body='{"after":'+next+',"strokes":['+strokes.join(',')+']}';
    this.pages.set(key,body);
    this.bytes+=body.length*2+256;
    while(this.bytes>8*1024*1024 || this.pages.size>1024) {
      const [old,value]=this.pages.entries().next().value;
      this.bytes-=value.length*2+256;
      this.pages.delete(old);
    }
    return body;
  }
}

// Cache only public drawing data. Cookies, admission and quotas never enter
// the shared response. A miss is checked against the active socket's view.
// Share only fully materialized bytes within the same edge isolate, never
// a Response stream tied to another request. Errors are not cached.
const pending=new Map();
export async function serveTile(request,env,ctx) {
  const url=new URL(request.url);
  if(request.method!=='GET' || !/^\/tiles\/[0-9a-f-]{36}\/(0|[1-9][0-9]{0,14})$/.test(url.pathname)
    || !/^[0-9a-f]{32}$/.test(request.headers.get('X-Board-Visitor'))) return new Response(null,{status:400});
  const key=new Request(url.origin+url.pathname);
  const cache=caches.default;
  let hit;
  try { hit=await cache.match(key); } catch {}
  let body=hit?.body, status='HIT';
  if(!hit) {
    let task=pending.get(key.url);
    status=task?'JOIN':'MISS';
    if(!task) {
      task=(async()=>{
        const response=await env.BOARD.get(env.BOARD.idFromName('public')).fetch(request);
        if(!response.ok) return {error:response.status};
        const bytes=await response.arrayBuffer();
        const stored=new Response(bytes,{headers:{'Content-Type':'application/json','Cache-Control':'public,max-age=300'}});
        ctx.waitUntil(cache.put(key,stored).catch(()=>{}));
        return {bytes};
      })();
      if(pending.size<32) pending.set(key.url,task);
    }
    try {
      const result=await task;
      if(result.error) return new Response(null,{status:result.error});
      body=result.bytes.slice(0);
    } finally {
      if(pending.get(key.url)===task) pending.delete(key.url);
    }
  }
  return new Response(body,{headers:{
    'Content-Type':'application/json','Cache-Control':'private, no-store',
    'X-Board-Cache':status
  }});
}
