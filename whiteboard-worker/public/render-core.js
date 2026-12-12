const CELL_SIZE = 1024;
const MAX_CELLS_PER_STROKE = 64;

export function boundsOf(stroke) {
  const margin = stroke.kind === 'sticker' ? stroke.size / 2 + stroke.width / 2 : stroke.width / 2;
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const [x, y] of stroke.points) {
    left = Math.min(left, x);
    top = Math.min(top, y);
    right = Math.max(right, x);
    bottom = Math.max(bottom, y);
  }
  return { left: left - margin, top: top - margin, right: right + margin, bottom: bottom + margin };
}

export function overlaps(a, b) {
  return a.left <= b.right && a.right >= b.left && a.top <= b.bottom && a.bottom >= b.top;
}

function cells(box) {
  const x0 = Math.floor(box.left / CELL_SIZE), x1 = Math.floor(box.right / CELL_SIZE);
  const y0 = Math.floor(box.top / CELL_SIZE), y1 = Math.floor(box.bottom / CELL_SIZE);
  return { x0, x1, y0, y1, count: (x1 - x0 + 1) * (y1 - y0 + 1) };
}

// Wide strokes live in a separate set so a single line cannot allocate an
// unbounded number of cells. The protocol gives each finalized stroke an ID.
export class StrokeIndex {
  byId = new Map();
  grid = new Map();
  wide = new Set();
  serial = 0;

  clear() {
    this.byId.clear();
    this.grid.clear();
    this.wide.clear();
  }

  remove(id) {
    const entry = this.byId.get(id);
    if (!entry) return;
    this.byId.delete(id);
    this.wide.delete(entry);
    for (const key of entry.keys) {
      const bucket = this.grid.get(key);
      bucket.delete(entry);
      if (!bucket.size) this.grid.delete(key);
    }
    return entry;
  }

  add(stroke) {
    const previous = this.byId.get(stroke.id);
    if (previous && ((previous.stroke.seq === stroke.seq && (previous.stroke.lod||0)<=(stroke.lod||0)) || stroke.seq == null)) return;
    if (previous) this.remove(stroke.id);
    const entry = { stroke, box: boundsOf(stroke), order: ++this.serial, keys: [] };
    this.byId.set(stroke.id, entry);
    const { x0, x1, y0, y1, count } = cells(entry.box);
    if (count > MAX_CELLS_PER_STROKE) {
      this.wide.add(entry);
    } else {
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          const key = x + ',' + y;
          if (!this.grid.has(key)) this.grid.set(key, new Set());
          this.grid.get(key).add(entry);
          entry.keys.push(key);
        }
      }
    }
    return entry;
  }

  inBox(box) {
    const { x0, x1, y0, y1, count } = cells(box);
    if (count > Math.max(16, this.byId.size)) {
      return [...this.byId.values()].filter(entry => overlaps(entry.box, box));
    }
    const hits = new Set();
    for (const entry of this.wide) if (overlaps(entry.box, box)) hits.add(entry);
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const bucket = this.grid.get(x + ',' + y);
        if (bucket) for (const entry of bucket) if (overlaps(entry.box, box)) hits.add(entry);
      }
    }
    return [...hits];
  }

  trim(view, limit, protectedBox) {
    if (this.byId.size <= limit) return [];
    const removed = [];
    for (const entry of this.byId.values()) {
      if (this.byId.size <= limit) break;
      if (!overlaps(entry.box, view) && (!protectedBox || !overlaps(entry.box, protectedBox))) {
        removed.push(entry.stroke.id);
        this.remove(entry.stroke.id);
      }
    }
    return removed;
  }
}

export function visibleBox(frame, padding = 0) {
  return {
    left: frame.x - padding, top: frame.y - padding,
    right: frame.x + frame.width / frame.zoom + padding,
    bottom: frame.y + frame.height / frame.zoom + padding
  };
}

const samples=new WeakMap();
const hatches=new WeakMap();
export function drawSwath(ctx,stroke,frame) {
  let image=samples.get(stroke);
  if(!image) {
    const {cols,rows}=stroke;
    image=typeof OffscreenCanvas==='function' ? new OffscreenCanvas(cols,rows) : document.createElement('canvas');
    image.width=cols; image.height=rows;
    const raster=image.getContext('2d'), buf=raster.createImageData(cols,rows);
    const raw=atob(stroke.data);
    for(let i=0;i<cols*rows;i++){
      const v=raw.charCodeAt(i*2)*256+raw.charCodeAt(i*2+1);
      if(v===1) continue;
      buf.data[i*4]=(v>>11)*255/31;
      buf.data[i*4+1]=((v>>5)&63)*255/63;
      buf.data[i*4+2]=(v&31)*255/31;
      buf.data[i*4+3]=255;
    }
    raster.putImageData(buf,0,0);
    samples.set(stroke,image);
  }
  const [[a,b],[c,d]]=stroke.points;
  const t=ctx.getTransform();
  const x=Math.round((a-frame.x)*t.a+t.e), y=Math.round((b-frame.y)*t.d+t.f);
  const w=Math.round((c-frame.x)*t.a+t.e)-x, h=Math.round((d-frame.y)*t.d+t.f)-y;
  if(w<=0 || h<=0) return;
  ctx.save();
  ctx.resetTransform();
  ctx.drawImage(image,x,y,w,h);
  ctx.restore();
}

export function drawStroke(ctx, stroke, frame, preview = false) {
  if(stroke.kind==='hatch') {
    ctx.save();
    ctx.strokeStyle=stroke.color;
    ctx.lineWidth=stroke.width;
    ctx.lineCap='round';
    const [x,y]=stroke.points[0];
    ctx.translate(x-frame.x,y-frame.y);
    let path=hatches.get(stroke);
    if (!path) {
      path=new Path2D();
      for(let i=1;i<stroke.points.length;i+=2){
        const a=stroke.points[i-1],b=stroke.points[i];
        path.moveTo(a[0]-x,a[1]-y);
        path.lineTo(b[0]-x,b[1]-y);
      }
      hatches.set(stroke,path);
    }
    ctx.stroke(path);
    ctx.restore();
    return;
  }
  if(stroke.kind==='swath') return drawSwath(ctx,stroke,frame);
  const pts = stroke.points;
  if (!pts.length) return;
  const [x, y] = pts[0];
  const kind = stroke.kind || 'pen';
  if (kind === 'sticker') {
    drawSticker(ctx, stroke, frame);
    return;
  }
  ctx.save();
  if (kind === 'erase') {
    if (preview) {
      ctx.globalAlpha = 0.72;
      ctx.strokeStyle = '#58696e';
      ctx.setLineDash([Math.max(stroke.width * 0.68, 2), Math.max(stroke.width * 0.38, 2)]);
    } else {
      ctx.globalCompositeOperation = 'destination-out';
      ctx.strokeStyle = '#000';
    }
  } else if (kind === 'line' || kind === 'rect' || kind === 'ellipse' || kind === 'triangle') {
    drawShape(ctx, stroke, frame, kind);
    ctx.restore();
    return;
  }
  ctx.beginPath();
  if (pts.length === 1 || pts.length === 2 && x === pts[1][0] && y === pts[1][1]) {
    ctx.fillStyle = kind === 'erase' && !preview ? '#000' : kind === 'erase' ? '#58696e' : stroke.color;
    ctx.beginPath();
    ctx.arc(x - frame.x, y - frame.y, stroke.width / 2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return;
  }
  if (kind !== 'erase') ctx.strokeStyle = stroke.color;
  ctx.lineWidth = stroke.width;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  // Keep paths near the origin so raster engines using float32 coordinates
  // retain sub-pixel precision even after a very long journey across the board.
  ctx.moveTo(x - frame.x, y - frame.y);
  for (let i = 1; i + 1 < pts.length; i++) {
    const a = pts[i], b = pts[i + 1];
    const ax = a[0] - frame.x, ay = a[1] - frame.y;
    ctx.quadraticCurveTo(ax, ay, (ax + (b[0] - frame.x)) / 2, (ay + (b[1] - frame.y)) / 2);
  }
  const end = pts[pts.length - 1];
  ctx.lineTo(end[0] - frame.x, end[1] - frame.y);
  ctx.stroke();
  ctx.restore();
}

function drawShape(ctx, stroke, frame, kind) {
  const [a, b = a] = stroke.points;
  const x1 = a[0] - frame.x, y1 = a[1] - frame.y;
  const x2 = b[0] - frame.x, y2 = b[1] - frame.y;
  ctx.beginPath();
  ctx.strokeStyle = stroke.color;
  ctx.lineWidth = stroke.width;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (kind === 'line') {
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
  } else if (kind === 'rect') {
    ctx.rect(x1, y1, x2 - x1, y2 - y1);
  } else if (kind === 'ellipse') {
    ctx.ellipse((x1 + x2) / 2, (y1 + y2) / 2, Math.abs(x2 - x1) / 2, Math.abs(y2 - y1) / 2, 0, 0, Math.PI * 2);
  } else {
    ctx.moveTo((x1 + x2) / 2, y1);
    ctx.lineTo(x2, y2);
    ctx.lineTo(x1, y2);
    ctx.closePath();
  }
  ctx.stroke();
}

function drawSticker(ctx, stroke, frame) {
  const [x, y] = stroke.points[0];
  const size = stroke.size;
  ctx.save();
  ctx.translate(x - frame.x - size / 2, y - frame.y - size / 2);
  ctx.scale(size / 100, size / 100);
  ctx.beginPath();
  ctx.strokeStyle = stroke.color;
  ctx.fillStyle = stroke.color;
  ctx.lineWidth = 6;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (stroke.sticker === 'star') {
    ctx.moveTo(50, 6); ctx.lineTo(61, 37); ctx.lineTo(94, 38); ctx.lineTo(68, 58);
    ctx.lineTo(77, 91); ctx.lineTo(50, 72); ctx.lineTo(23, 91); ctx.lineTo(32, 58);
    ctx.lineTo(6, 38); ctx.lineTo(39, 37); ctx.closePath();
    ctx.fill();
  } else if (stroke.sticker === 'heart') {
    ctx.moveTo(50, 88);
    ctx.bezierCurveTo(41, 78, 10, 55, 10, 32);
    ctx.bezierCurveTo(10, 8, 39, 6, 50, 27);
    ctx.bezierCurveTo(61, 6, 90, 8, 90, 32);
    ctx.bezierCurveTo(90, 55, 59, 78, 50, 88);
    ctx.fill();
  } else if (stroke.sticker === 'sparkle') {
    ctx.moveTo(50, 4); ctx.lineTo(60, 39); ctx.lineTo(96, 50); ctx.lineTo(60, 61);
    ctx.lineTo(50, 96); ctx.lineTo(40, 61); ctx.lineTo(4, 50); ctx.lineTo(40, 39);
    ctx.closePath(); ctx.fill();
    ctx.beginPath(); ctx.moveTo(82, 8); ctx.lineTo(85, 19); ctx.lineTo(96, 22); ctx.lineTo(85, 25); ctx.lineTo(82, 36); ctx.lineTo(79, 25); ctx.lineTo(68, 22); ctx.lineTo(79, 19); ctx.closePath(); ctx.fill();
  } else {
    ctx.arc(50, 50, 39, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(37, 41, 3, 0, Math.PI * 2); ctx.arc(63, 41, 3, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath(); ctx.arc(50, 45, 22, 0.2, Math.PI - 0.2); ctx.stroke();
  }
  ctx.restore();
}

function compare(a, b) {
  const seqA = a.stroke.seq ?? Infinity, seqB = b.stroke.seq ?? Infinity;
  return seqA === seqB ? a.order - b.order : seqA - seqB;
}

function sameFrame(a, b) {
  return a && a.x === b.x && a.y === b.y && a.zoom === b.zoom &&
    a.width === b.width && a.height === b.height && a.ratio === b.ratio;
}

export function framePixels(frame) {
  return [Math.max(1, Math.round(frame.width * frame.ratio)), Math.max(1, Math.round(frame.height * frame.ratio))];
}

export function applyView(ctx, frame) {
  const s = frame.ratio * frame.zoom;
  ctx.setTransform(s, 0, 0, s, 0, 0);
}

// Both execution paths use exactly the same painter. The main-thread fallback
// can yield between strokes, whereas the worker can finish its frame in one go.
export class HistoryPainter {
  constructor(surface) {
    this.surface = surface;
    this.ctx = surface.getContext('2d');
    if (!this.ctx) throw new Error('Canvas 2D unavailable');
    this.frame = null;
    this.lastEntry = null;
  }

  *paint(index, frame, changes) {
    const ctx = this.ctx;
    const [width, height] = framePixels(frame);
    const full = changes.reset || !sameFrame(this.frame, frame);
    const visible = visibleBox(frame, 2 / (frame.ratio * frame.zoom));
    let entries;
    let clip;
    this.damage = null;
    if (full) {
      if (this.surface.width !== width) this.surface.width = width;
      if (this.surface.height !== height) this.surface.height = height;
      this.lastEntry = null;
      entries = index.inBox(visible);
    } else {
      entries = changes.added.filter(entry => overlaps(entry.box, visible));
      const old = changes.removed.filter(box => overlaps(box, visible));
      if (!entries.length && !old.length) return;
      const mustReorder = old.length || this.lastEntry && entries.some(entry => compare(entry, this.lastEntry) < 0);
      {
        // New history pages may contain strokes underneath pixels already drawn.
        // Repaint only their affected visible rectangle in server order.
        let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
        for (const box of [...old, ...entries.map(entry => entry.box)]) {
          left = Math.min(left, box.left); top = Math.min(top, box.top);
          right = Math.max(right, box.right); bottom = Math.max(bottom, box.bottom);
        }
        const s = frame.zoom * frame.ratio;
        const x = Math.max(0, Math.floor((left - frame.x) * s) - 2);
        const y = Math.max(0, Math.floor((top - frame.y) * s) - 2);
        const r = Math.min(width, Math.ceil((right - frame.x) * s) + 2);
        const b = Math.min(height, Math.ceil((bottom - frame.y) * s) + 2);
        if (r <= x || b <= y) return;
        this.damage = [x, y, r - x, b - y];
        if (mustReorder) {
          clip = this.damage;
        entries = index.inBox({
          left: frame.x + (x - 1) / s, top: frame.y + (y - 1) / s,
          right: frame.x + (r + 1) / s, bottom: frame.y + (b + 1) / s
        });
        }
      }
    }
    entries.sort(compare);
    this.frame = frame;
    ctx.save();
    try {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      if (full) ctx.clearRect(0, 0, width, height);
      if (clip) {
        ctx.beginPath();
        ctx.rect(...clip);
        ctx.clip();
        ctx.clearRect(...clip);
      }
      applyView(ctx, frame);
      for (const entry of entries) {
        drawStroke(ctx, entry.stroke, frame);
        if (!this.lastEntry || compare(entry, this.lastEntry) > 0) this.lastEntry = entry;
        yield;
      }
    } finally {
      ctx.restore();
    }
    return true;
  }
}
