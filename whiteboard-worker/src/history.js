const TILE_SIZES = [1024, 8192, 65536, 1048576];
const PAGE_SIZE = 24;
export const MAX_EDGE = TILE_SIZES[TILE_SIZES.length - 1];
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
    || input.points.length < 1 || input.points.length > (input.kind === 'hatch' ? 1200 : 256)) return null;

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

function levelFor(box) {
  const edge = Math.max(box[2] - box[0], box[3] - box[1]);
  return TILE_SIZES.findIndex(size => size >= edge);
}

function tileKeys(box, level, base) {
  const keys = [];
  const size = TILE_SIZES[level];
  for (let x = Math.floor(box[0] / size); x <= Math.floor(box[2] / size); x++) {
    for (let y = Math.floor(box[1] / size); y <= Math.floor(box[3] / size); y++) {
      keys.push([base, level, x, y].join('/'));
    }
  }
  return keys;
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
      CREATE TABLE IF NOT EXISTS tiles (
        tile TEXT NOT NULL, seq INTEGER NOT NULL, PRIMARY KEY (tile, seq)
      ) WITHOUT ROWID;
    `);
  }

  reset() {
    this.high=null;
    this.bounds=[];
    this.bodies=new Cache(16*1024*1024);
    this.minis=new Cache(8*1024*1024);
  }

  latest() {
    return this.high ??= this.sql.exec('SELECT COALESCE(MAX(seq), 0) AS seq FROM strokes').one().seq;
  }

  store(stroke, box) {
    const body = JSON.stringify(stroke);
    const existing = this.sql.exec('SELECT seq, body FROM strokes WHERE id = ?', stroke.id).toArray()[0];
    if (existing) return { seq: existing.seq, duplicate: true, conflict: existing.body !== body };

    const result = this.storage.transactionSync(() => {
      const { seq } = this.sql.exec(
        'INSERT INTO strokes(id,body,x0,y0,x1,y1) VALUES(?,?,?,?,?,?) RETURNING seq',
        stroke.id, body, ...box,
      ).one();
      // A mark spans at most four buckets per level. Coarser copies bound the
      // number of index lookups even when zoomed out over a large empty area.
      const keys = [];
      const base = levelFor(box);
      for (let level = base; level < TILE_SIZES.length; level++) {
        keys.push(...tileKeys(box, level, base));
      }
      this.sql.exec('INSERT INTO tiles(tile,seq) SELECT value, ? FROM json_each(?)',
        seq, JSON.stringify(keys));
      return { seq, duplicate: false, conflict: false };
    });
    this.high=result.seq;
    this.bodies.put(result.seq,body);
    return result;
  }

  // The only deletion is a full reset. Load bounds incrementally, once per
  // resident object, with keyset pagination even if sequence numbers have gaps.
  select(after,through,limit,box,cached) {
    const rows=this.bounds;
    let lo=0, hi=rows.length;
    while(lo<hi) {
      const mid=(lo+hi)>>>1;
      if(rows[mid].seq<=after) lo=mid+1;
      else hi=mid;
    }
    const ids=[];
    while(ids.length<limit) {
      if(lo===rows.length) {
        const last=rows.at(-1)?.seq || 0;
        if(last>=through) break;
        const batch=this.sql.exec('SELECT seq,x0,y0,x1,y1 FROM strokes WHERE seq>? ORDER BY seq LIMIT 256',last);
        for(const r of batch) rows.push({seq:r.seq,box:[r.x0,r.y0,r.x1,r.y1]});
        if(lo===rows.length) break;
      }
      const row=rows[lo++];
      if(row.seq>through) break;
      if(row.seq>after && (!box || (overlaps(row.box,box) && !overlaps(row.box,cached)))) ids.push(row.seq);
    }
    return ids;
  }

  read(ids) {
    const missing=ids.filter(id=>!this.bodies.has(id));
    const found=new Map(ids.map(id=>[id,this.bodies.get(id)]));
    if(missing.length) {
      const query='SELECT seq,body FROM strokes WHERE seq IN ('+missing.map(()=>'?').join(',')+')';
      for(const {seq,body} of this.sql.exec(query,...missing)) {
        found.set(seq,body);
        this.bodies.put(seq,body);
      }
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
    const ids=high>50000
      ? Array.from(this.sql.exec('SELECT seq FROM strokes WHERE seq>? ORDER BY seq LIMIT 49',after),r=>r.seq)
      : this.select(after,high,49);
    const page=ids.slice(0,48);
    const marks=new Map(page.map(id=>[id,this.minis.get(id)]));
    for(const stroke of this.read(page.filter(id=>!marks.get(id)))) {
      const body=JSON.stringify(miniature(stroke.seq,stroke));
      marks.set(stroke.seq,body);
      this.minis.put(stroke.seq,body);
    }
    return {marks:page.map(id=>JSON.parse(marks.get(id))),more:ids.length>48};
  }

  page(box, after, through, cached) {
    if(through<=50000) {
      const ids=this.select(after,through,PAGE_SIZE+1,box,cached);
      return {strokes:this.read(ids.slice(0,PAGE_SIZE)),after:ids.length>PAGE_SIZE?ids[PAGE_SIZE-1]:null};
    }
    // Bound even a dense tile scan when every candidate is excluded.
    const end=Math.min(through,after+1024);
    // Skip whole strokes already delivered for the previous completed view.
    const exclude = cached ? 'AND (s.x1 < ? OR s.y1 < ? OR s.x0 > ? OR s.y0 > ?)' : '';
    const seqs = new Set();
    const viewLevel = levelFor(box);
    for (let base = 0; base < TILE_SIZES.length; base++) {
      const level = Math.max(viewLevel, base);
      for (const key of tileKeys(box, level, base)) {
        // Use the covering (tile,seq) index in sequence order with keyset
        // pagination. Don't repeatedly sort an entire popular tile to read a page.
        const rows = this.sql.exec(`
          SELECT t.seq FROM tiles t CROSS JOIN strokes s ON s.seq = t.seq
          WHERE t.tile = ? AND t.seq > ? AND t.seq <= ?
            AND s.x1 >= ? AND s.y1 >= ? AND s.x0 <= ? AND s.y0 <= ?
          ${exclude}
          ORDER BY t.seq LIMIT ?`,
          key, after, end, ...box, ...(cached || []), PAGE_SIZE + 1);
        for (const row of rows) seqs.add(row.seq);
      }
    }
    const sorted = [...seqs].sort((a, b) => a - b);
    const page = sorted.slice(0, PAGE_SIZE);
    const next = sorted.length > PAGE_SIZE ? page[page.length - 1] : end<through ? end : null;
    if (!page.length) return { strokes: [], after: next };
    return { strokes:this.read(page), after:next };
  }
}
