// Disposable snapshots live separately from the durable pending-stroke outbox.
// Limit both entry count and payload. A blocked/private database is a miss.
export const MAX_CHARS=6*1024*1024;
const BUDGET=24*1024*1024;
const MAX_ITEMS=24;
let connection;
function open() {
  return connection??=new Promise(resolve=>{
    try {
      const req=indexedDB.open('pjmi-tiles-v2',1);
      const timeout=setTimeout(()=>resolve(null),600);
      req.onupgradeneeded=()=>req.result.createObjectStore('tiles').createIndex('age','time');
      req.onerror=req.onblocked=()=>resolve(null);
      req.onsuccess=()=>{
        clearTimeout(timeout);
        req.result.onversionchange=()=>req.result.close();
        resolve(req.result);
      };
    } catch { resolve(null); }
  });
}

export async function readTile(key) {
  const db=await open();
  if(!db) return null;
  return new Promise(resolve=>{
    try {
      const req=db.transaction('tiles').objectStore('tiles').get(key);
      req.onsuccess=()=>resolve(req.result);
      req.onerror=()=>resolve(null);
    } catch { resolve(null); }
  });
}

export async function saveTile(key,through,parts) {
  const chars=parts.reduce((n,p)=>n+p.length,0);
  if(chars>MAX_CHARS) return;
  const db=await open();
  if(!db) return;
  try {
    const store=db.transaction('tiles','readwrite').objectStore('tiles');
    // Existing index supports compound array keys. Inspect keys only so an
    // eviction never deserializes every other large snapshot on the main thread.
    const cursor=store.index('age').openKeyCursor();
    const entries=[];
    let bytes=chars*2+512;
    cursor.onsuccess=()=>{
      const row=cursor.result;
      if(row) {
        const meta=Array.isArray(row.key)?row.key:[row.key,1049088,0];
        if(row.primaryKey===key) {
          if(meta[2]>=through) return;
        } else {
          entries.push([row.primaryKey,meta[1]]);
          bytes+=meta[1];
        }
        row.continue();
        return;
      }
      while(entries.length>=MAX_ITEMS || bytes>BUDGET) {
        const [old,size]=entries.shift();
        store.delete(old);
        bytes-=size;
      }
      store.put({through,parts,time:[Date.now(),chars*2+512,through]},key);
    };
  } catch { /* Quota and private-mode failures must never block drawing. */ }
}

export async function clearTiles() {
  const db=await open();
  try { db?.transaction('tiles','readwrite').objectStore('tiles').clear(); } catch {}
}
