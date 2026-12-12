import { HistoryPainter, StrokeIndex, applyView, boundsOf, drawStroke, framePixels, overlaps, visibleBox } from './render-core.js';


const MODES = new Set(['auto', 'high', 'economy']);

function resolution(mode, adaptive, width, height) {
  const device = window.devicePixelRatio || 1;
  const request = mode === 'high' ? Math.max(1.5, Math.min(3, device)) :
    mode === 'economy' ? 1 : Math.max(1, Math.min(3, device) * adaptive);
  const pixelBudget = mode === 'high' ? 8400000 : mode === 'economy' ? 2400000 : 5800000;
  return Math.min(request, Math.sqrt(pixelBudget / (width * height)), 8192 / width, 8192 / height);
}

export function createRenderer(historyCanvas, previewCanvas, onEviction) {
  const touch = navigator.maxTouchPoints>0;
  const CACHE_LIMIT = touch ? 800 : 1600;
  const display = historyCanvas.getContext('2d');
  const ink = previewCanvas.getContext('2d');
  const index = new StrokeIndex();
  const previews = new Map(), bridges = new Map();
  const additions = new Map(), removals = new Set();
  let removedBoxes = [];
  let view = { x: 0, y: 0, zoom: 1 };
  let width = 1, height = 1, quality = 'auto', adaptive = 1;
  let minRevision = 0, revision = 0, displayed = null;
  let coverage = null, trimAt = CACHE_LIMIT + 128, lastTrim = null;
  let inkArea = null, inkFrame = null;
  let worker = null, ready = false, fallback = null;
  let raf = 0, sliceRequest = 0, timer = 0, destroyed = false, busy = false;
  let dirty = true, inkDirty = true, reset = true, trimNeeded = false;
  let queuedPreview;
  let moving = false, settleTimer, paintTimer, lastPaint = -Infinity;
  let slow = 0, fast = 0;

  historyCanvas.style.transformOrigin = '0 0';

  function frame() {
    return { ...view, width, height, ratio: resolution(quality, adaptive, width, height) };
  }

  // Keep ink at screen size, but cache a border around mobile history.
  // Reuse that raster until a gesture moves past its border.
  function historyFrame(screen) {
    if (!touch && width*height>4500000) return screen;
    const margin=touch ? .14 : .09;
    const padX=Math.ceil(width*margin), padY=Math.ceil(height*margin);
    const w=width+padX*2,h=height+padY*2;
    const target=resolution(quality,adaptive,w,h);
    const ratio=moving ? Math.min(touch?1.15:1.5,target) :
      touch && quality==='auto' ? Math.min(2,target) : target;
    const cached=displayed;
    if (cached && cached.width===w && cached.height===h &&
        cached.x<=view.x && cached.y<=view.y &&
        cached.x+w/cached.zoom>=view.x+width/view.zoom &&
        cached.y+h/cached.zoom>=view.y+height/view.zoom &&
        ((moving && Math.abs(Math.log(view.zoom/cached.zoom))<.25) ||
         (cached.zoom===view.zoom && cached.ratio===ratio))) return cached;
    return {...screen,width:w,height:h,ratio,
      x:view.x-padX/view.zoom,y:view.y-padY/view.zoom};
  }

  function projectLastFrame() {
    if (!displayed) return;
    const x = (displayed.x - view.x) * view.zoom;
    const y = (displayed.y - view.y) * view.zoom;
    const scale = view.zoom / displayed.zoom;
    historyCanvas.style.transform = x || y || scale !== 1 ?
      'translate(' + x + 'px,' + y + 'px) scale(' + scale + ')' : '';
  }

  function schedule() {
    if (!raf && !destroyed) raf = requestAnimationFrame(flush);
  }

  function damage(box) {
    if (!inkArea) inkArea = { ...box };
    else {
      inkArea.left = Math.min(inkArea.left, box.left);
      inkArea.top = Math.min(inkArea.top, box.top);
      inkArea.right = Math.max(inkArea.right, box.right);
      inkArea.bottom = Math.max(inkArea.bottom, box.bottom);
    }
    inkDirty = true;
  }

  function paintInk(f) {
    inkDirty = false;
    if (!previews.size && !bridges.size && !inkArea) return;
    const [pw, ph] = framePixels(f);
    const moved = !inkFrame || f.x !== inkFrame.x || f.y !== inkFrame.y || f.zoom !== inkFrame.zoom ||
      f.ratio !== inkFrame.ratio || pw !== previewCanvas.width || ph !== previewCanvas.height;
    inkFrame = f;
    if (previewCanvas.width !== pw) previewCanvas.width = pw;
    if (previewCanvas.height !== ph) previewCanvas.height = ph;
    let area = inkArea;
    inkArea = null;
    const s = f.zoom * f.ratio;
    let x = 0, y = 0, right = pw, bottom = ph;
    if (!moved && area) {
      x = Math.max(0, Math.floor((area.left - f.x) * s) - 2);
      y = Math.max(0, Math.floor((area.top - f.y) * s) - 2);
      right = Math.min(pw, Math.ceil((area.right - f.x) * s) + 2);
      bottom = Math.min(ph, Math.ceil((area.bottom - f.y) * s) + 2);
      if (x >= right || y >= bottom) return;
    }
    // Pending offline strokes can stay on this surface for a long time. A
    // moving pen only clears its damaged pixels and replays intersecting ink.
    area = { left: f.x + (x - 1) / s, top: f.y + (y - 1) / s,
      right: f.x + (right + 1) / s, bottom: f.y + (bottom + 1) / s };
    ink.save();
    ink.setTransform(1, 0, 0, 1, 0, 0);
    ink.beginPath();
    ink.rect(x, y, right - x, bottom - y);
    ink.clip();
    ink.clearRect(x, y, right - x, bottom - y);
    applyView(ink, f);
    for (const [key, item] of bridges) {
      if (!previews.has(key) && overlaps(area, item.box)) drawStroke(ink, item.stroke, f);
    }
    for (const item of previews.values()) {
      if (overlaps(area, item.box)) drawStroke(ink, item.stroke, f, true);
    }
    ink.restore();
  }

  function tune(elapsed) {
    if (quality !== 'auto' || (window.devicePixelRatio || 1) <= 1) return;
    slow = elapsed > 32 ? slow + 1 : 0;
    fast = elapsed < 10 ? fast + 1 : 0;
    let next = adaptive;
    if (slow >= 3) next = Math.max(0.45, adaptive - 0.15);
    if (fast >= 30) next = Math.min(1, adaptive + 0.1);
    if (next !== adaptive) {
      adaptive = next;
      slow = fast = 0;
      dirty = inkDirty = true;
    }
  }

  function present(f, version, elapsed, source, region) {
    busy = false;
    if (destroyed) return;
    if (version < minRevision) { schedule(); return; }
    if (source) {
      const [pw, ph] = framePixels(f);
      if (historyCanvas.width !== pw) historyCanvas.width = pw;
      if (historyCanvas.height !== ph) historyCanvas.height = ph;
      historyCanvas.style.width = f.width + 'px';
      historyCanvas.style.height = f.height + 'px';
      if (region) {
        display.globalCompositeOperation = 'source-over';
        display.clearRect(...region);
        display.drawImage(source, region[0], region[1]);
      } else {
        display.globalCompositeOperation = 'copy';
        display.drawImage(source, 0, 0);
      }
      displayed = f;
      projectLastFrame();
      if (!moving) tune(elapsed);
    }
    for (const [id, bridge] of bridges) {
      if (bridge.revision <= version) {
        bridges.delete(id);
        damage(bridge.box);
      }
    }
    if (dirty || inkDirty) schedule();
  }

  function localPaint(f, version, changes) {
    fallback ??= new HistoryPainter(document.createElement('canvas'));
    const work = fallback.paint(index, f, changes);
    let elapsed = 0;
    function slice() {
      sliceRequest = 0;
      const start = performance.now();
      let step;
      do {
        step = work.next();
      } while (!step.done && performance.now() - start < 5);
      elapsed += performance.now() - start;
      if (step.done) present(f, version, elapsed, step.value ? fallback.surface : null);
      else sliceRequest = requestAnimationFrame(slice);
    }
    slice();
  }

  function useFallback() {
    window.clearTimeout(timer);
    worker?.terminate();
    worker = null;
    ready = true;
    busy = false;
    dirty = reset = true;
    schedule();
  }

  function flush() {
    if (queuedPreview) {
      setPreview(queuedPreview.id, queuedPreview);
      queuedPreview = null;
    }
    raf = 0;
    const screen = frame();
    if (inkDirty) {
      if (touch && quality==='auto') screen.ratio=Math.min(2,screen.ratio);
      paintInk(screen);
    }
    if (busy || !ready || !dirty) return;
    const f=historyFrame(screen);
    if (f===displayed && !trimNeeded && !reset && !additions.size && !removals.size && !removedBoxes.length) {
      dirty=false;
      return;
    }
    // CSS projects the previous image at display speed during gestures.
    const wait=(worker ? 50 : 100)-(performance.now()-lastPaint);
    if (moving && wait>0) {
      if (!paintTimer) paintTimer=setTimeout(()=>{ paintTimer=0; schedule(); },wait);
      return;
    }
    lastPaint = performance.now();
    if (trimNeeded) {
      trimNeeded = false;
      const padded = visibleBox(f, 128 / f.zoom);
      const removed = index.trim(padded, CACHE_LIMIT, coverage);
      trimAt = Math.max(CACHE_LIMIT, index.byId.size) + 128;
      lastTrim = f;
      for (const id of removed) {
        additions.delete(id);
        removals.add(id);
        // Each evicted entry is outside this frame so its old ink cannot occur
        // on a partial redraw. A view change already forces a complete redraw.
      }
      if (removed.length && !coverage) onEviction?.();
    }
    const changed = Array.from(additions.values());
    const dropped = Array.from(removals);
    const full = reset;
    const old = removedBoxes;
    additions.clear();
    removals.clear();
    removedBoxes = [];
    dirty = reset = false;
    busy = true;
    if (worker) {
      try {
        worker.postMessage({ frame: f, revision, add: changed.map(entry => entry.stroke), drop: dropped, reset: full });
      } catch {
        useFallback();
      }
    } else {
      localPaint(f, revision, { reset: full, added: changed, removed: old });
    }
  }

  function start() {
    if (typeof Worker !== 'function' || typeof OffscreenCanvas !== 'function') {
      useFallback();
      return;
    }
    try {
      worker = new Worker(new URL('./render-worker.js', import.meta.url), { type: 'module' });
      timer = window.setTimeout(useFallback, 4000);
      worker.onerror = useFallback;
      worker.onmessageerror = useFallback;
      worker.onmessage = ({ data }) => {
        if (data.ready) {
          window.clearTimeout(timer);
          ready = true;
          schedule();
        } else if (data.failed) {
          useFallback();
        } else {
          try {
            present(data.frame, data.revision, data.elapsed, data.bitmap, data.region);
          } finally {
            data.bitmap?.close();
          }
        }
      };
    } catch {
      useFallback();
    }
  }

  function addStroke(stroke) {
    const old = index.byId.get(stroke.id);
    const entry = index.add(stroke);
    if (!entry) return;
    if (old) removedBoxes.push(old.box);
    removals.delete(stroke.id);
    additions.set(stroke.id, entry);
    revision++;
    if (previews.has(stroke.id)) bridges.set(stroke.id, { revision, stroke, box: entry.box });
    if (index.byId.size >= trimAt) trimNeeded = true;
    dirty = true;
    schedule();
  }

  function setPreview(id, stroke) {
      if (queuedPreview?.id === id) queuedPreview = null;
      const previous = previews.get(id);
      if (previous) damage(previous.box);
      if (stroke) {
        const box = boundsOf(stroke);
        previews.set(id, { stroke, box });
        damage(box);
      } else if (!previews.delete(id)) return;
      schedule();
    }

  start();
  return {
    addStroke,
    addStrokes(strokes) { for (const stroke of strokes) addStroke(stroke); },
    setCoverage(box) {
      coverage = box;
      if (index.byId.size > CACHE_LIMIT) {
        trimNeeded = dirty = true;
        schedule();
      }
    },
    resize(cssWidth, cssHeight) {
      const w = Math.max(1, cssWidth), h = Math.max(1, cssHeight);
      width = w;
      height = h;
      dirty = inkDirty = true;
      trimNeeded = index.byId.size > CACHE_LIMIT;
      schedule();
    },
    setView(camera) {
      if (displayed) {
        moving = true;
        clearTimeout(settleTimer);
        settleTimer = setTimeout(() => { moving = false; dirty=true; schedule(); }, 120);
      }
      view = { x: camera.x, y: camera.y, zoom: camera.zoom };
      projectLastFrame();
      dirty = inkDirty = true;
      if (index.byId.size > CACHE_LIMIT && (!lastTrim || lastTrim.zoom !== view.zoom ||
          Math.abs(lastTrim.x - view.x) > width / (3 * view.zoom) ||
          Math.abs(lastTrim.y - view.y) > height / (3 * view.zoom))) trimNeeded = true;
      schedule();
    },
    setQuality(mode) {
      if (!MODES.has(mode) || mode === quality) return;
      quality = mode;
      adaptive = 1;
      slow = fast = 0;
      dirty = inkDirty = true;
      schedule();
    },
    queuePreview(stroke) { queuedPreview = stroke; schedule(); },
    setPreview,
    clearHistory() {
      minRevision = revision + 1;
      queuedPreview = inkArea = displayed = null;
      previews.clear();
      display.clearRect(0,0,historyCanvas.width,historyCanvas.height);
      ink.clearRect(0,0,previewCanvas.width,previewCanvas.height);
      index.clear();
      additions.clear();
      removals.clear();
      bridges.clear();
      removedBoxes = [];
      trimAt = CACHE_LIMIT + 128;
      inkFrame = null;
      revision++;
      dirty = inkDirty = reset = true;
      schedule();
    },
    destroy() {
      destroyed = true;
      clearTimeout(paintTimer);
      clearTimeout(settleTimer);
      cancelAnimationFrame(raf);
      cancelAnimationFrame(sliceRequest);
      window.clearTimeout(timer);
      worker?.terminate();
      index.clear();
      previews.clear();
      bridges.clear();
    }
  };
}
