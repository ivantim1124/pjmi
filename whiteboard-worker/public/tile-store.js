// Disposable snapshots live separately from the durable pending-stroke outbox.
// Limit both entry count and payload. A blocked/private database is a miss.
const MAX_CHARS=512*1024;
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
  if(parts.reduce((n,p)=>n+p.length,0)>MAX_CHARS) return;
  const db=await open();
  if(!db) return;
  try {
    const store=db.transaction('tiles','readwrite').objectStore('tiles');
    const check=store.get(key);
    check.onsuccess=()=>{
      if(check.result?.through>=through) return;
      store.put({through,parts,time:Date.now()},key);
      const count=store.count();
      count.onsuccess=()=>{
        if(count.result<=MAX_ITEMS) return;
        const oldest=store.index('age').openKeyCursor();
        oldest.onsuccess=()=>{ if(oldest.result) store.delete(oldest.result.primaryKey); };
      };
    };
  } catch { /* Quota and private-mode failures must never block drawing. */ }
}

export async function clearTiles() {
  const db=await open();
  try { db?.transaction('tiles','readwrite').objectStore('tiles').clear(); } catch {}
}
