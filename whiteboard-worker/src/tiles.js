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

  manifest(box,through) {
    if(!through) return [];
    let size=1024;
    while(Math.max(box[2]-box[0],box[3]-box[1])>size*2) size*=2;
    const ids=[];
    for(let x=Math.floor(box[0]/size); x<=Math.floor(box[2]/size); x++) {
      for(let y=Math.floor(box[1]/size); y<=Math.floor(box[3]/size); y++) {
        const key=[size,x,y].join('/');
        let id=this.current.get(key);
        if(!id) {
          id=crypto.randomUUID();
          const bounds=[x*size,y*size,(x+1)*size,(y+1)*size];
          this.current.set(key,id);
          this.versions.set(id,{key,box:bounds,through,cursors:new Set([0])});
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

  invalidate(box) {
    for(const [key,id] of this.current)
      if(overlaps(this.versions.get(id).box,box)) this.current.delete(key);
  }

  page(id,after,history,meter) {
    const tile=this.versions.get(id);
    if(!tile || !tile.cursors.has(after)) return null;
    const key=id+'/'+after;
    if(this.pages.has(key)) return this.pages.get(key);
    const strokes=[];
    let next=after, length=0;
    for(let i=0;i<6 && next!==null && length<196608;i++) {
      if(meter.level>=4) return null;
      const page=history.page(tile.box,next,tile.through,null);
      for(const stroke of page.strokes) {
        const item=JSON.stringify(stroke);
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
export async function serveTile(request,env,ctx) {
  const url=new URL(request.url);
  if(request.method!=='GET' || !/^\/tiles\/[0-9a-f-]{36}\/(0|[1-9][0-9]{0,14})$/.test(url.pathname)
    || !/^[0-9a-f]{32}$/.test(request.headers.get('X-Board-Visitor'))) return new Response(null,{status:400});
  const key=new Request(url.origin+url.pathname);
  const cache=caches.default;
  let hit;
  try { hit=await cache.match(key); } catch {}
  const response=hit || await env.BOARD.get(env.BOARD.idFromName('public')).fetch(request);
  if(!response.ok) return response;
  if(!hit) ctx.waitUntil(cache.put(key,response.clone()).catch(()=>{}));
  return new Response(response.body,{headers:{
    'Content-Type':'application/json','Cache-Control':'private, no-store',
    'X-Board-Cache':hit?'HIT':'MISS'
  }});
}
