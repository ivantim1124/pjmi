const PAGE_SIZE=24;
const MAP_PACK=384;
const BLOCK=128;
export const MAX_EDGE = 1048576;
export const MAX_COORDINATE = 1e12;
const STROKE_KINDS = new Set(['pen', 'erase', 'line', 'rect', 'ellipse', 'triangle', 'sticker', 'swath', 'hatch']);
const STICKERS = new Set(['star', 'heart', 'sparkle', 'smile']);

export function validBox(box) {
  return Array.isArray(box) && box.length === 4
    && box.every(value => Number.isFinite(value) && Math.abs(value) <= MAX_COORDINATE)
    && box[0] <= box[2] && box[1] <= box[3]
    && Math.max(box[2] - box[0], box[3] - box[1]) <= MAX_EDGE;
}

export function overlaps(box, other) {
  return box && other && box[0] <= other[2] && box[2] >= other[0]
    && box[1] <= other[3] && box[3] >= other[1];
}

export function validId(id) {
  return typeof id === 'string' && /^[A-Za-z0-9_-]{8,96}$/.test(id);
}

export function parseStroke(input) {
  if (!input || !validId(input.id) || typeof input.color !== 'string'
    || !/^#[a-fA-F0-9]{6}$/.test(input.color) || !Number.isFinite(input.width)
    || input.width < 0.25 || input.width > 128 || !Array.isArray(input.points)
    || input.points.length < 1 || input.points.length > (input.kind === 'hatch' ? 3600 : 256)) return null;

  const kind = input.kind;
  if (kind != null && !STROKE_KINDS.has(kind)) return null;
  if (kind==='hatch' && input.points.length%2) return null;
  const shape = ['line', 'rect', 'ellipse', 'triangle'].includes(kind);
  if (shape && input.points.length !== 2) return null;
  if (kind === 'sticker' && (!STICKERS.has(input.sticker) || input.points.length !== 1
    || !Number.isFinite(input.size) || input.size < 16 || input.size > 512)) return null;

  const box = [Infinity, Infinity, -Infinity, -Infinity];
  const radius = kind === 'sticker' ? input.size / 2 + input.width / 2 : input.width / 2;
  for (const point of input.points) {
    if (!Array.isArray(point) || point.length !== 2
      || !point.every(n => Number.isFinite(n) && Math.abs(n) <= MAX_COORDINATE)) return null;
    box[0] = Math.min(box[0], point[0] - radius);
    box[1] = Math.min(box[1], point[1] - radius);
    box[2] = Math.max(box[2], point[0] + radius);
    box[3] = Math.max(box[3], point[1] + radius);
  }
  if (Math.max(box[2] - box[0], box[3] - box[1]) > MAX_EDGE) return null;
  const stroke = { id: input.id, color: input.color.toLowerCase(), width: input.width, points: input.points };
  if (kind != null) stroke.kind = kind;
  if (kind === 'swath') {
    const {cols,rows,data}=input;
    if (input.points.length!==2 || !Number.isInteger(cols) || !Number.isInteger(rows) ||
        cols<1 || rows<1 || cols>768 || rows>768 || cols*rows>8192 ||
        typeof data!=='string' || data.length!==4*Math.ceil(cols*rows*2/3) || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) return null;
    try { if(atob(data).length!==cols*rows*2) return null; } catch { return null; }
    Object.assign(stroke,{cols,rows,data});
  }
  if (kind === 'sticker') {
    stroke.sticker = input.sticker;
    stroke.size = input.size;
  }
  return { stroke, box };
}

// Bound both string payload and entry overhead per live board.
class Cache extends Map {
  constructor(limit) { super(); this.limit=limit; this.bytes=0; }
  put(key,value) {
    if (this.has(key)) return;
    this.set(key,value);
    this.bytes+=value.length*2+128;
    while (this.bytes>this.limit) {
      const first=this.keys().next().value;
      this.bytes-=this.get(first).length*2+128;
      this.delete(first);
    }
  }
}

export class History {
  constructor(storage) {
    this.reset();
    this.storage = storage;
    this.sql = storage.sql;
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS strokes (
        seq INTEGER PRIMARY KEY, id TEXT UNIQUE NOT NULL, body TEXT NOT NULL,
        x0 REAL NOT NULL, y0 REAL NOT NULL, x1 REAL NOT NULL, y1 REAL NOT NULL
      );
      CREATE TABLE IF NOT EXISTS stroke_packs (start INTEGER PRIMARY KEY, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS map_packs (start INTEGER PRIMARY KEY, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS bounds_blocks (start INTEGER PRIMARY KEY, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS map_blocks (start INTEGER PRIMARY KEY, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS tiles (
        tile TEXT NOT NULL, seq INTEGER NOT NULL, PRIMARY KEY (tile, seq)
      ) WITHOUT ROWID;
    `);
  }

  reset() {
    this.high=null;
    this.blocks=new Map();
    this.tail=[];
    this.stats={bodyHits:0,packedRows:0,rawRows:0,mapHits:0,packWrites:0};
    this.absent=new Set();
    this.noPacks=false;

    this.bodies=new Cache(16*1024*1024);
    this.minis=new Cache(8*1024*1024);
  }

  latest() {
    return this.high ??= this.sql.exec('SELECT COALESCE(MAX(seq), 0) AS seq FROM strokes').one().seq;
  }

  store(stroke, box) {
    return this.storeMany([{stroke,box}])[0];
  }

  // RETURNING order is unspecified. Match by id and publish only after commit.
  storeMany(items,charge) {
    const bodies=items.map(({stroke})=>JSON.stringify(stroke));
    const write=()=>{
      const values=items.map(()=>'(?,?,?,?,?,?)').join(',');
      const args=items.flatMap(({stroke,box},i)=>[stroke.id,bodies[i],...box]);
      const added=new Map(Array.from(this.sql.exec(
        'INSERT INTO strokes(id,body,x0,y0,x1,y1) VALUES '+values+
        ' ON CONFLICT(id) DO NOTHING RETURNING id,seq',...args
      ),r=>[r.id,r.seq]));
      if(added.size && charge) charge(added.size);
      return items.map(({stroke},i)=>{
        if(added.has(stroke.id)) return {seq:added.get(stroke.id),duplicate:false,conflict:false};
        const old=this.sql.exec('SELECT seq,body FROM strokes WHERE id=?',stroke.id).one();
        return {seq:old.seq,duplicate:true,conflict:old.body!==bodies[i]};
      });
    };
    const results=charge || items.length>1 ? this.storage.transactionSync(write) : write();
    return this.publish(items,bodies,results);
  }

  // A robot batch occupies one physical row keyed by its LAST logical seq.
  // Plain inserts thus still allocate the next seq. The reserved ':' key
  // records job-local IDs so reconnects can recover charges via the ID index.
  robotIndex(job) {
    const index=new Map();
    for(const {id,seq} of this.sql.exec(
      'SELECT id,seq FROM strokes WHERE id>=? AND id<?',':'+job+':',':'+job+';')) {
      const ids=id.split(':')[2].split(',');
      ids.forEach((suffix,i)=>index.set(job+'_'+suffix,seq-ids.length+1+i));
    }
    return index;
  }

  storeRobot(items,job,index,limit,exhausted) {
    const fresh=items.filter(({stroke})=>!index.has(stroke.id));
    if(index.size+fresh.length>limit) throw exhausted;
    const bodies=items.map(({stroke})=>JSON.stringify(stroke));
    const first=this.latest()+1;
    let next=first;
    const results=items.map(({stroke},i)=>{
      const seq=index.get(stroke.id);
      if(!seq) return {seq:next++,duplicate:false,conflict:false};
      const {seq:ignored,...old}=this.read([seq])[0];
      return {seq,duplicate:true,conflict:JSON.stringify(old)!==bodies[i]};
    });
    if(fresh.length) {
      const key=':'+job+':'+fresh.map(({stroke})=>stroke.id.slice(job.length+1)).join(',');
      // SQLite's flexible typing lets the bounds query load the small box
      // list without reading the full drawing. Numeric x0 is legacy/manual.
      this.sql.exec('INSERT INTO strokes VALUES(?,?,?,?,?,?,?)',next-1,key,
        fresh.map(({stroke})=>JSON.stringify(stroke)).join('\n'),
        JSON.stringify(fresh.map(item=>item.box)),0,0,0);
      fresh.forEach(({stroke},i)=>index.set(stroke.id,first+i));
    }
    return this.publish(items,bodies,results);
  }

  publish(items,bodies,results) {
    results.forEach(({seq,duplicate},i)=>{
      if(duplicate) return;
      this.high=seq;
      const start=seq-(seq-1)%BLOCK;
      if(seq===start || this.tail.at(-1)?.seq!==seq-1) this.tail=[];
      this.tail.push({seq,box:items[i].box});
      if(this.tail.length===BLOCK) this.saveBlock(start,this.tail);
      this.bodies.put(seq,bodies[i]);
    });
    return results;
  }

  // Derived indexes are disposable. Only persist complete immutable ranges.
  saveBlock(start,rows) {
    this.remember(start,rows);
    try {
      this.sql.exec('INSERT OR IGNORE INTO bounds_blocks VALUES (?,?)',start,JSON.stringify(rows));
    } catch { /* The stroke table remains authoritative. */ }
  }

  remember(start,rows) {
    this.blocks.set(start,rows);
    if(this.blocks.size>400) this.blocks.delete(this.blocks.keys().next().value);
  }

  block(start) {
    if(this.blocks.has(start)) return this.blocks.get(start);
    if(this.tail[0]?.seq===start && this.tail.at(-1).seq===this.latest()) return this.tail;
    const end=start+BLOCK-1;
    if(end<=this.latest()) {
      const saved=this.sql.exec('SELECT data FROM bounds_blocks WHERE start=?',start).toArray()[0];
      if(saved) {
        const rows=JSON.parse(saved.data);
        this.remember(start,rows);
        return rows;
      }
    }
    const rows=[];
    // At most eight logical strokes share a row, including across blocks.
    for(const r of this.sql.exec(
      'SELECT seq,x0,y0,x1,y1 FROM strokes WHERE seq BETWEEN ? AND ? ORDER BY seq',start,end+7
    )) {
      const boxes=typeof r.x0==='string'?JSON.parse(r.x0):[[r.x0,r.y0,r.x1,r.y1]];
      boxes.forEach((box,i)=>{
        const seq=r.seq-boxes.length+1+i;
        if(seq>=start && seq<=end) rows.push({seq,box});
      });
    }
    if(end<=this.latest()) this.saveBlock(start,rows);
    else this.tail=rows;
    return rows;
  }

  // Snapshots are derived ONLY from rows already fetched. Never prefetch
  // an entire range to serve one sparse viewport or write per visitor.
  snapshot(table,start,count,cache) {
    if(this.noPacks || this.storage.level>=1 || this.storage.written>=70000 ||
       this.storage.raw?.databaseSize>800*1024*1024) return;
    const parts=[];
    let length=0;
    for(let id=start;id<start+count;id++) {
      const body=cache.get(id);
      if(!body || (length+=body.length)>1200000) return;
      parts.push(body);
    }
    try {
      // JSON.stringify escapes line breaks inside strings, so we can restore
      // individual bodies without parsing all the geometry in a pack.
      this.sql.exec('INSERT OR IGNORE INTO '+table+' VALUES(?,?)',start,parts.join('\n'));
      this.absent.delete(table+start);
      this.stats.packWrites++;
    } catch { this.noPacks=true; }
  }

  restore(table,start,count,cache) {
    const key=table+start;
    if(this.absent.has(key)) return false;
    const row=this.sql.exec('SELECT data FROM '+table+' WHERE start=?',start).toArray()[0];
    if(row) {
      const lines=row.data.split('\n');
      if(lines.length===count) {
        lines.forEach((body,i)=>cache.put(start+i,body));
        return true;
      }
    }
    if(this.absent.size>=2048) this.absent.delete(this.absent.values().next().value);
    this.absent.add(key);
    return false;
  }

  read(ids) {
    const found=new Map(),groups=new Map();
    for(const id of ids) {
      if(this.bodies.has(id)) {
        found.set(id,this.bodies.get(id));
        this.stats.bodyHits++;
      } else {
        const start=id-(id-1)%PAGE_SIZE;
        if(!groups.has(start)) groups.set(start,[]);
        groups.get(start).push(id);
      }
    }
    const missing=[],build=[];
    for(const [start,group] of groups) {
      if((group.length>=6 || this.absent.has('stroke_packs'+start)) && start+PAGE_SIZE-1<=this.latest()) {
        if(this.restore('stroke_packs',start,PAGE_SIZE,this.bodies)) {
          for(const id of group) found.set(id,this.bodies.get(id));
          this.stats.packedRows+=group.length;
          continue;
        }
        build.push(start);
      }
      missing.push(...group);
    }
    if(missing.length) {
      const contiguous=missing.at(-1)-missing[0]+1===missing.length;
      const rows=contiguous
        ? this.sql.exec('SELECT seq,body FROM strokes WHERE seq BETWEEN ? AND (SELECT MIN(seq) FROM strokes WHERE seq>=?)',missing[0],missing.at(-1))
        : this.sql.exec(
        'WITH wanted(n) AS (VALUES '+missing.map(()=>'(?)').join(',')+
        ') SELECT seq,body FROM strokes WHERE seq IN (SELECT (SELECT MIN(seq) FROM strokes WHERE seq>=n) FROM wanted)',...missing);
      for(const {seq,body} of rows) {
        const parts=body.split('\n');
        parts.forEach((part,i)=>{
          const id=seq-parts.length+1+i;
          found.set(id,part);
          this.bodies.put(id,part);
        });
        this.stats.rawRows++;
      }
      for(const start of build) this.snapshot('stroke_packs',start,PAGE_SIZE,this.bodies);
    }
    return ids.map(seq=>({...JSON.parse(found.get(seq)),seq}));
  }

  overview(after,miniature,cacheOnly=false) {
    if(cacheOnly) {
      const marks=[];
      while(marks.length<48 && this.minis.has(after+1))
        marks.push(JSON.parse(this.minis.get(++after)));
      return {marks,more:this.minis.has(after+1),limited:true};
    }
    const high=this.latest();
    // Rejoin the aligned page after a partial resume, avoiding a permanent
    // offset that used to bypass every saved map page after reconnect.
    const start=after-after%48+1;
    const end=Math.min(high,start+47);
    const more=high>end;
    const page=Array.from({length:Math.max(0,end-after)},(_,i)=>after+i+1);
    const base=after-after%MAP_PACK+1;
    const complete=base+MAP_PACK-1<=high;
    const cold=page.some(id=>!this.minis.has(id));
    if(cold && complete) this.restore('map_packs',base,MAP_PACK,this.minis);
    let build=end===start+47 && page.some(id=>!this.minis.has(id));
    if(build) {
      const saved=this.sql.exec('SELECT data FROM map_blocks WHERE start=?',start).toArray()[0];
      if(saved) {
        for(const mark of JSON.parse(saved.data)) this.minis.put(mark.seq,JSON.stringify(mark));
        build=false;
      }
    }
    if(!build && cold) this.stats.mapHits+=page.length;
    const marks=new Map(page.map(id=>[id,this.minis.get(id)]));
    for(const stroke of this.read(page.filter(id=>!marks.get(id)))) {
      const body=JSON.stringify(miniature(stroke.seq,stroke));
      marks.set(stroke.seq,body);
      this.minis.put(stroke.seq,body);
    }
    const result=page.map(id=>JSON.parse(marks.get(id)));
    if(complete && this.absent.has('map_packs'+base) && end===base+MAP_PACK-1)
      this.snapshot('map_packs',base,MAP_PACK,this.minis);
    if(build && !complete && start===after+1 && !(this.storage.written>=70000)) {
      try { this.sql.exec('INSERT OR IGNORE INTO map_blocks VALUES (?,?)',after+1,JSON.stringify(result)); }
      catch { /* Rebuild from strokes on demand. */ }
    }
    return {marks:result,more};
  }

  page(box,after,through,cached) {
    const ids=[];
    // Cap work per request even for a sparse viewport on a cold legacy board.
    const end=Math.min(through,after+2048);
    for(let start=after-after%BLOCK+1;start<=end;start+=BLOCK) {
      for(const row of this.block(start)) {
        if(row.seq<=after || row.seq>end || !overlaps(row.box,box) || overlaps(row.box,cached)) continue;
        if(ids.length===PAGE_SIZE) return {strokes:this.read(ids),after:ids.at(-1)};
        ids.push(row.seq);
      }
    }
    return {strokes:this.read(ids),after:end<through?end:null};
  }
}
