import { packInk, unpackInk } from './ink-codec.js';
import { readTile, saveTile, clearTiles, MAX_CHARS } from './tile-store.js';
import { boundsOf, overlaps } from './render-core.js';
const WORLD_LIMIT = 1e12;
const MAX_QUEUED = 2048;

// IndexedDB keeps unsent marks through a reload. A restricted browser can still
// collaborate using its in-memory queue when persistent storage is unavailable.
function openOutbox() {
  return new Promise(resolve => {
    try {
      const request = indexedDB.open('pjmi-whiteboard', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('outbox', { keyPath: 'stroke.id' });
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => db.close();
        resolve(db);
      };
      request.onerror = request.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export function connectBoard({ visitor, onSeat, onRobotError, onMapInk, onQuota, resetBoard, identity, onColor, onLocation, stateChanged, addStrokes, setPreview, setCoverage }) {
  const database = openOutbox();
  let mapSeq=0, mapLoading=true, mapTimer;
  let mapParts=[], mapSize=0, savedSeq=0;
  async function resumeMap() {
    const generation=epoch, peer=socket;
    mapLoading=true;
    if(!mapSeq) {
      const saved=await readTile('map/'+generation);
      if(generation!==epoch || peer!==socket) return;
      if(saved?.parts) {
        try {
          for(const part of saved.parts) {
            if(generation!==epoch || peer!==socket) return;
            for(const mark of JSON.parse(part)) appendMap(mark);
            await new Promise(resolve=>setTimeout(resolve,0));
          }
          savedSeq=mapSeq;
        } catch { /* Resume from the last successfully drawn mark. */ }
      }
    }
    if(generation===epoch && peer===socket) loadMap();
  }
  function loadMap() {
    mapLoading=true;
    send({type:'overview',after:mapSeq,epoch,packed:true});
  }
  function appendMap(mark) {
    if (mark.seq<=mapSeq) return;
    onMapInk(unpackInk(mark));
    // Save only a contiguous prefix: budget protection may skip old marks.
    if(mapSize<=MAX_CHARS) {
      if(mark.seq!==mapSeq+1) mapSize=Infinity;
      else {
        const part=JSON.stringify(mark);
        mapSize+=part.length+2;
        if(!mapParts.length || mapParts.at(-1).length>=48) mapParts.push([]);
        mapParts.at(-1).push(part);
      }
      if(mapSize>MAX_CHARS) mapParts=[];
    }
    mapSeq=mark.seq;
  }
  let robotReply, admitted=false, ended=false;
  let epoch = 1, synced = false;
  try { epoch = Number(localStorage.boardEpoch) || 1; } catch {}
  const pending = new Map();
  const remote = new Map();
  let socket, connection = 'connecting', online = null, notice = '';
  let camera, subscription, request = 0, complete = null;
  let handshakeTimer, heartbeat;
  let reconnectTimer, viewTimer, pageTimer, commitTimer, pingTimer, remoteTimer;
  let retry = 0, waitingId = null, busyDelay = 300, parked = false;

  let batching=false, single=false, packedPreview=false;
  let locationTimer;
  function locate() {
    if (locationTimer) return;
    locationTimer = setTimeout(() => {
      locationTimer = null;
      if (admitted && camera) send({type:'location',box:camera});
    }, 250);
  }
  function identify() {
    if (identity.color) send({type:'identity', ...identity});
    locate();
  }
  function status() { stateChanged(connection, online, pending.size, notice); }
  function store(action) {
    return database.then(db => {
      if (db) action(db.transaction('outbox', 'readwrite').objectStore('outbox'));
    }).catch(() => {});
  }

  database.then(db => {
    if (!db) return;
    const read = db.transaction('outbox', 'readonly').objectStore('outbox').getAll();
    read.onsuccess = () => {
      const entries = read.result.sort((a, b) => a.created - b.created);
      for (const entry of entries) {
        if ((entry.epoch ?? 1) < epoch) {
          store(outbox => outbox.delete(entry.stroke.id));
          continue;
        }
        if (!pending.has(entry.stroke.id)) {
          pending.set(entry.stroke.id, entry);
          setPreview(entry.stroke.id, entry.stroke);
        }
      }
      status();
      flush();
    };
  }).catch(() => {});

  function send(data) {
    if (socket?.readyState !== WebSocket.OPEN) return false;
    try {
      socket.send(typeof data === 'string' ? data : JSON.stringify(data));
      return true;
    } catch {
      socket.close();
      return false;
    }
  }

  function flush() {
    if (!synced || waitingId || commitTimer || socket?.readyState !== WebSocket.OPEN) return;
    const next=pending.values().next().value;
    if(!next) return;
    const strokes=[];
    let length=128;
    for(const entry of pending.values()) {
      if(entry.job!==next.job || entry.epoch!==next.epoch) break;
      const size=JSON.stringify(entry.stroke).length+1;
      if(strokes.length && length+size>(next.job?.startsWith('b_')?192:96)*1024) break;
      strokes.push(entry.stroke);
      length+=size;
      if(!batching || single || strokes.length===8) break;
    }
    if(batching && !single && strokes.length<8) {
      const windowMs=next.job?.startsWith('b_')?520:next.job?220:50;
      const age=performance.timeOrigin+performance.now()-next.created;
      if(age>=0 && age<windowMs) {
        commitTimer=setTimeout(()=>{commitTimer=null;flush();},Math.ceil(windowMs-age));
        return;
      }
    }
    const payload=strokes.length===1 ? {type:'commit',stroke:next.stroke} : {type:'commits',strokes};
    if(!send({...payload,job:next.job,epoch:next.epoch??1})) return;
    single=false;
    waitingId=strokes.at(-1).id;
    commitTimer = setTimeout(() => disconnect(socket), 20000);
  }

  function finish(id, seq) {
    const entry = pending.get(id);
    if (!entry) return;
    if (Number.isSafeInteger(seq)) addStrokes([{ ...entry.stroke, seq }]);
    setPreview(id, null);
    pending.delete(id);
    store(outbox => outbox.delete(id));
    if (id === waitingId) {
      clearTimeout(commitTimer);
      commitTimer = waitingId = null;
      busyDelay = 300;
    }
    status();
    flush();
  }

  function dropRemote(id) {
    if (remote.delete(id) && !pending.has(id)) setPreview(id, null);
    if (!remote.size) {
      clearInterval(remoteTimer);
      remoteTimer = null;
    }
  }

  function rememberRemote(stroke) {
    if (pending.has(stroke.id)) return;
    remote.set(stroke.id, Date.now());
    setPreview(stroke.id, stroke);
    if (!remoteTimer) remoteTimer = setInterval(() => {
      const stale = Date.now() - 45000;
      for (const [id, seen] of remote) if (seen < stale) dropRemote(id);
    }, 10000);
  }

  let loading, fallbackUntil=0, tileBytes=0, lod=0, subscribedLod=-1;
  const tileCache=new Map();
  const counts={hits:0,misses:0,joins:0,local:0};
  let sampleTimer;
  function flushSample() {
    clearTimeout(sampleTimer);
    sampleTimer=null;
    if(!admitted || !Object.values(counts).some(Boolean)) return;
    if(send({type:'cacheSample',...counts})) {
      for(const k in counts) counts[k]=0;
    }
  }
  function noteCache(field) {
    counts[field]=Math.min(256,counts[field]+1);
    sampleTimer??=setTimeout(flushSample,1500);
  }
  function cancelTiles() {
    loading?.abort();
    loading=null;
  }

  async function loadTiles(data) {
    if(data.request!==request || data.epoch!==epoch || !admitted || !subscription) return;
    const [left,top,right,bottom]=subscription;
    const area={left,top,right,bottom};
    cancelTiles();
    const controller=loading=new AbortController();
    const {signal}=controller;
    const queue=data.tiles?.slice() ?? data.ids.map(id=>({id}));
    const seen=new Set();
    async function download() {
      while(queue.length && !signal.aborted) {
        const {id,key,through}=queue.shift();
        const name=key && data.epoch+'/'+key;
        let saved=name && await readTile(name);
        if(signal.aborted) return;
        if(!Number.isSafeInteger(saved?.through) || saved.through>through ||
            through-saved.through>2048 || !Array.isArray(saved.parts)) saved=null;
        const parts=saved?.parts || [];
        let size=0;
        function paint(strokes) {
          const fresh=[];
          for(const stroke of strokes) {
            if(seen.has(stroke.seq)) continue;
            seen.add(stroke.seq);
            const decoded=unpackInk(stroke);
            if(overlaps(boundsOf(decoded),area)) fresh.push(decoded);
          }
          if(fresh.length) addStrokes(fresh);
        }
        for(const part of parts) {
          size+=part.length;
          paint(JSON.parse(part));
          if(part.length>65536) {
            await new Promise(resolve=>setTimeout(resolve,0));
            if(signal.aborted) return;
          }
        }
        if(saved && saved.through===through) { noteCache('local'); continue; }
        let after=saved?.through || 0;
        do {
          const path='/tiles/'+id+'/'+after;
          let body=tileCache.get(path);
          if(body) noteCache('local');
          if(!body) {
            const timeout=setTimeout(()=>controller.abort(),10000);
            try {
              const response=await fetch(path,{signal,headers:{'X-Board-Visitor':visitor,'X-Board-Delta':saved?'1':'0'}});
              if(!response.ok) throw new Error('Tile unavailable');
              body=await response.text();
              const field={HIT:'hits',MISS:'misses',JOIN:'joins'}[response.headers.get('X-Board-Cache')];
              if(field) noteCache(field);
            } finally { clearTimeout(timeout); }
          }
          if(signal.aborted || data.request!==request || data.epoch!==epoch) return;
          const page=JSON.parse(body);
          if(!Array.isArray(page.strokes) || (page.after!==null &&
            (!Number.isSafeInteger(page.after) || page.after<=after))) throw new Error('Invalid tile');
          if(!tileCache.has(path)) {
            tileCache.set(path,body);
            tileBytes+=body.length*2+128;
            while(tileBytes>4*1024*1024 || tileCache.size>256) {
              const [old,value]=tileCache.entries().next().value;
              tileBytes-=value.length*2+128;
              tileCache.delete(old);
            }
          }
          paint(page.strokes);
          if(name && page.strokes.length && size<=MAX_CHARS) {
            const part=JSON.stringify(page.strokes);
            size+=part.length;
            if(size<=MAX_CHARS) parts.push(part);
          }
          after=page.after;
          if(after!==null) await new Promise(resolve=>setTimeout(resolve,16));
        } while(after!==null && !signal.aborted);
        if(name && !signal.aborted && size<=MAX_CHARS) saveTile(name,through,parts);
      }
    }
    try {
      await Promise.all([download(),download()]);
      if(loading===controller && !signal.aborted) {
        complete=data.request;

      }
    } catch {
      if(loading!==controller || data.request!==request || !admitted) return;
      fallbackUntil=Date.now()+60000;
      subscribe(true);
    }
  }

  function subscribe(force = false) {
    if (!admitted || !camera || socket?.readyState !== WebSocket.OPEN) return;
    const [x, y, right, bottom] = camera;
    const w = right - x, h = bottom - y;
    if (!force && subscription && subscribedLod===lod) {
      const [l, t, r, b] = subscription;
      if (x >= l && y >= t && right <= r && bottom <= b && w * 3 >= r - l && h * 3 >= b - t) return;
    }
    clearTimeout(pageTimer);
    cancelTiles();
    const clamp = n => Math.max(-WORLD_LIMIT, Math.min(WORLD_LIMIT, n));
    subscription = [clamp(x - w * .30), clamp(y - h * .30), clamp(right + w * .30), clamp(bottom + h * .30)];
    const [left, top, maxX, maxY] = subscription;
    setCoverage({ left, top, right: maxX, bottom: maxY });
    const reuse = !force && complete===request && subscribedLod===lod ? complete : null;
    subscribedLod=lod;
    complete=null;
    send({ type: 'view', request: ++request, box: subscription, reuse, lod, packed:true, tiles:Date.now()>=fallbackUntil });
  }

  function nextPage(after, delay) {
    clearTimeout(pageTimer);
    const currentRequest = request;
    pageTimer = setTimeout(() => {
      if (currentRequest === request) send({ type: 'more', request, after });
    }, delay);
  }

  function handle(message) {
    if (message === 'pong') {
      clearTimeout(pingTimer);
      return;
    }
    let data;
    try { data = JSON.parse(message); } catch { return; }
    receive(data);
  }

  function receive(data) {
    switch (data.type) {
      case 'bundle':
        for(const part of data.messages) receive(part);
        break;
      case 'split':
        clearTimeout(commitTimer);
        commitTimer=waitingId=null;
        single=true;
        flush();
        break;
      case 'maintenance':
        ended=true;
        admitted=synced=false;
        cancelTiles();
        clearTimeout(mapTimer);
        clearTimeout(pageTimer);
        clearTimeout(commitTimer);
        clearTimeout(handshakeTimer);
        onSeat(data);
        setTimeout(() => {
          ended=false;
          onSeat({type:'connecting'});
          reconnect(true);
        }, data.remaining + Math.random()*15000);
        break;
      case 'duplicate':
      case 'expired':
        ended=true;
        admitted=false;
        clearTimeout(handshakeTimer);
        onSeat(data);
        break;
      case 'waiting':
        clearTimeout(handshakeTimer);
        onSeat(data);
        break;
      case 'admitted':
        batching=data.batch===true;
        packedPreview=data.packedPreview===true;
        admitted=true;
        connection='online';
        onSeat(data);
        identify();
        subscribe(true);
        status();
        break;
      case 'overview':
        for (const mark of data.marks) appendMap(mark);
        if(data.limited) { notice='節省讀取中，全局地圖僅顯示快取與新筆跡'; status(); }
        if(mapParts.length && mapSeq>savedSeq && (!data.more || mapSeq-savedSeq>=1536)) {
          saveTile('map/'+epoch,mapSeq,mapParts.map(items=>'['+items.join(',')+']'));
          savedSeq=mapSeq;
        }
        mapLoading=data.more;
        if (data.more) mapTimer=setTimeout(loadMap,150);
        break;
      case 'mapInk':
        // While paging, the next ordered page also includes new commits.
        if (!mapLoading) appendMap(data.mark);
        break;
      case 'quota': onQuota(data.left); break;
      case 'robot':
        if(!data.paused) onQuota(data.left);
        robotReply?.(data);
        robotReply=null;
        break;
      case 'epoch':
        // During a rolling deployment an older room can still answer.
        if (!admitted) { disconnect(socket); return; }
        clearTimeout(handshakeTimer);
        if (data.epoch > epoch) {
          epoch = data.epoch;
          try { localStorage.boardEpoch = epoch; } catch {}
          clearTimeout(commitTimer);
          clearTimeout(pageTimer);
          commitTimer = waitingId = null;
          for (const id of remote.keys()) dropRemote(id);
          cancelTiles();
          clearTiles();
          tileCache.clear();
          tileBytes=0;
          mapSeq=mapSize=savedSeq=0;
          mapParts=[];
          resetBoard();
          for (const [id,entry] of pending) {
            if ((entry.epoch ?? 1) < epoch) {
              pending.delete(id);
              store(outbox => outbox.delete(id));
            } else setPreview(id,entry.stroke);
          }
          notice = '';
          subscribe(true);
          status();
        }
        retry = 0;
        clearTimeout(mapTimer);
        resumeMap();
        synced = true;
        flush();
        break;
      case 'color': onColor(data.color); locate(); break;
      case 'location': onLocation(data); break;
      case 'presence':
        online = data.count;
        status();
        break;
      case 'tiles': loadTiles(data); break;
      case 'page':
        if (data.request !== request) break;
        addStrokes(data.strokes);
        if (data.after != null) nextPage(data.after, 55);
        else complete=request;
        break;
      case 'preview':
        rememberRemote(unpackInk(data.stroke));
        break;
      case 'commit':
        addStrokes([data.stroke]);
        dropRemote(data.stroke.id);
        break;
      case 'cancel':
        dropRemote(data.id);
        break;
      case 'ack':
        finish(data.id, data.seq);
        break;
      case 'error':
        if (data.code === 'busy' && data.id && data.id === waitingId) {
          clearTimeout(commitTimer);
          waitingId = null;
          busyDelay = Math.min(busyDelay * 2, 10000);
          commitTimer = setTimeout(() => { commitTimer = null; flush(); }, busyDelay);
        } else if (data.code === 'busy' && data.request === request) {
          if (data.after != null) nextPage(data.after, 650);
          else {
            clearTimeout(viewTimer);
            viewTimer = setTimeout(() => { viewTimer = null; subscribe(true); }, 650);
          }
        } else if (data.id && ['invalid', 'conflict'].includes(data.code) && pending.has(data.id)) {
          const failedJob = pending.get(data.id).job;
          if (failedJob) onRobotError(failedJob);
          notice = failedJob ? '自動畫同步失敗' : '有一筆筆跡無法同步';
          finish(data.id);
        }
        break;
    }
  }

  function reconnect(immediate = false) {
    clearTimeout(reconnectTimer);
    if (ended || parked || socket) return;
    const delay = immediate ? 0 : Math.min(60000, 450 * 2 ** Math.min(retry++, 8)) + Math.random() * 300;
    reconnectTimer = setTimeout(open, delay);
  }

  function open() {
    if (ended || socket || parked) return;
    connection = 'connecting';
    status();
    const url = new URL('/ws', location.href);
    url.searchParams.set('visitor',visitor);
    url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
    let ws;
    try { ws = new WebSocket(url.href); } catch {
      connection = 'offline';
      status();
      reconnect();
      return;
    }
    socket = ws;
    handshakeTimer = setTimeout(() => disconnect(ws), 12000);
    ws.onopen = () => {
      if (socket !== ws) return ws.close();
      heartbeat = setInterval(() => probe(ws), 25000);
      status();
    };
    ws.onmessage = e => { if (ws === socket) handle(e.data); };
    ws.onerror = () => disconnect(ws);
    ws.onclose = event => {
      if (ws !== socket) return;
      admitted=false;
      if (!ended && (event?.code===4002 || event?.code===4003)) {
        ended=true;
        onSeat({type:event.code===4002?'expired':'duplicate'});
      }
      if(!ended) onSeat({type:'connecting'});
      clearInterval(heartbeat);
      clearTimeout(handshakeTimer);
      clearTimeout(mapTimer);
      cancelTiles();
      synced = false;
      robotReply?.({});
      robotReply=null;
      clearTimeout(commitTimer);
      clearTimeout(pingTimer);
      clearTimeout(pageTimer);
      commitTimer = waitingId = socket = subscription = null;
      complete=null;
      setCoverage(null);
      for (const id of remote.keys()) dropRemote(id);
      connection = 'offline';
      onLocation(null);
      online = null;
      status();
      reconnect();
    };
  }

  function disconnect(ws) {
    if (!ws || ws !== socket) return;
    ws.onclose();
    try { ws.close(); } catch {}
  }

  function probe(ws) {
    if (ws !== socket) return;
    if (!send('ping')) return disconnect(ws);
    clearTimeout(pingTimer);
    pingTimer = setTimeout(() => disconnect(ws), 12000);
  }

  function revalidate() {
    if (!socket) return reconnect(true);
    if (socket.readyState === WebSocket.CONNECTING) return;
    probe(socket);
    subscribe(complete!==request);
  }
  window.addEventListener('online', revalidate);
  window.addEventListener('offline', () => {
    clearTimeout(reconnectTimer);
    connection = 'offline';
    online = null;
    status();
    disconnect(socket);
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') revalidate();
  });
  window.addEventListener('pagehide', () => {
    flushSample();
    parked = true;
    clearTimeout(reconnectTimer);
    disconnect(socket);
  });
  window.addEventListener('pageshow', e => {
    if (e.persisted) { parked = false; revalidate(); }
  });
  open();

  return {
    endTurn() {
      ended=true;
      admitted=false;
      onSeat({type:'expired'});
      disconnect(socket);
    },
    rejoin() { ended=false; reconnect(true); },
    identify,
    invalidateCoverage() { cancelTiles(); complete=subscription=null; },
    setViewport(box,zoom=1) {
      lod=zoom<=0.125?2:zoom<=0.5?1:0;
      camera = box;
      locate();
      if (!subscription && socket?.readyState === WebSocket.OPEN) {
        subscribe(true);
        return;
      }
      // Throttle instead of debouncing. Long, continuous pans must keep loading.
      if (viewTimer) return;
      viewTimer = setTimeout(() => { viewTimer = null; subscribe(); }, 100);
    },
    quota() { send({type:'quota'}); },
    startRobot(palette,count) {
      return new Promise(resolve=>{
        if (!synced || robotReply || !send({type:'robot',palette,count,epoch,grouped:true})) return resolve({});
        robotReply=resolve;
      });
    },
    jobPending(job) {
      for (const entry of pending.values()) if (entry.job===job) return true;
      return false;
    },
    robotReady() { return synced && socket?.readyState === WebSocket.OPEN && pending.size < (batching?8:3); },
    canDraw() {
      if (!admitted) return false;
      if (pending.size < MAX_QUEUED) return true;
      notice = '待同步筆跡已滿，請稍後繪圖';
      status();
      return false;
    },
    preview(stroke,job) {
      // The local preview is already drawn. Always send the final commit.
      if(online===1 || !admitted || socket?.bufferedAmount>=65536) return;
      send({type:'preview',job,epoch,stroke:packedPreview?packInk(stroke):stroke});
    },
    cancel(id) { send({ type: 'cancel', id }); },
    commit(stroke,job) {
      const entry = { stroke, job, epoch, created: performance.timeOrigin + performance.now() };
      pending.set(stroke.id, entry);
      store(outbox => outbox.put(entry));
      notice = '';
      status();
      flush();
    }
  };
}
