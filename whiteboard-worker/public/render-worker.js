import { HistoryPainter, StrokeIndex } from './render-core.js';

const index = new StrokeIndex();
const painter = new HistoryPainter(new OffscreenCanvas(1, 1));
let copy;

// A snapshot keeps the painter's backing pixels for the next incremental draw.
// Some engines expose OffscreenCanvas but have incomplete createImageBitmap support.
async function snapshot(surface) {
  if (!copy && typeof createImageBitmap === 'function') {
    try {
      return await createImageBitmap(surface);
    } catch { /* fall through to the transfer-based copy */ }
  }
  copy ??= new OffscreenCanvas(1, 1);
  if (copy.width !== surface.width) copy.width = surface.width;
  if (copy.height !== surface.height) copy.height = surface.height;
  copy.getContext('2d').drawImage(surface, 0, 0);
  return copy.transferToImageBitmap();
}

self.onmessage = async ({ data }) => {
  try {
    if (data.reset) index.clear();
    const changes = { reset: data.reset, added: [], removed: [] };
    for (const id of data.drop) {
      const old = index.remove(id);
      if (old) changes.removed.push(old.box);
    }
    for (const stroke of data.add) {
      const old = index.byId.get(stroke.id);
      const entry = index.add(stroke);
      if (entry) {
        changes.added.push(entry);
        if (old) changes.removed.push(old.box);
      }
    }
    const start = performance.now();
    const work = painter.paint(index, data.frame, changes);
    let step;
    do { step = work.next(); } while (!step.done);
    const changed = step.value;
    let region = changed && painter.damage;
    let bitmap;
    if (region && region[2] * region[3] < painter.surface.width * painter.surface.height * .6) {
      try { bitmap = await createImageBitmap(painter.surface, ...region); } catch {}
    }
    if (!bitmap) {
      region = null;
      bitmap = changed ? await snapshot(painter.surface) : null;
    }
    const elapsed = performance.now() - start;
    self.postMessage({ frame: data.frame, revision: data.revision, elapsed, bitmap, region }, bitmap ? [bitmap] : []);
  } catch {
    self.postMessage({ failed: true });
  }
};
self.postMessage({ ready: true });
