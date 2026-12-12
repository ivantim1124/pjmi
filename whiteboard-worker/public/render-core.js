const CELL_SIZE = 1024;
const MAX_CELLS_PER_STROKE = 64;

export function boundsOf(stroke) {
  const margin = stroke.width / 2;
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
    if (previous && (previous.stroke.seq === stroke.seq || stroke.seq == null)) return;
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

export function drawStroke(ctx, stroke, frame) {
  const pts = stroke.points;
  if (!pts.length) return;
  const [x, y] = pts[0];
  ctx.beginPath();
  if (pts.length === 1 || pts.length === 2 && x === pts[1][0] && y === pts[1][1]) {
    ctx.fillStyle = stroke.color;
    ctx.arc(x - frame.x, y - frame.y, stroke.width / 2, 0, Math.PI * 2);
    ctx.fill();
    return;
  }
  ctx.strokeStyle = stroke.color;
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
      if (mustReorder) {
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
        clip = [x, y, r - x, b - y];
        entries = index.inBox({
          left: frame.x + (x - 1) / s, top: frame.y + (y - 1) / s,
          right: frame.x + (r + 1) / s, bottom: frame.y + (b + 1) / s
        });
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
