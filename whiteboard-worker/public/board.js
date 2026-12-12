import { connectBoard } from './network.js';
import { createRenderer } from './render.js';

const byId = id => document.getElementById(id);
const board = byId('board');
const renderer = createRenderer(byId('ink'), byId('preview'), () => network.invalidateCoverage());
const widthInput = byId('width');
const qualityInput = byId('quality');
const settings = document.querySelector('.settings');
const toolButtons = [...document.querySelectorAll('button[data-tool]')];
const stickerButtons = [...document.querySelectorAll('button[data-sticker]')];
const colorButtons = [...document.querySelectorAll('button[data-color]')];
const toolMenus = [...document.querySelectorAll('[data-tool-menu]')];
const stickerMenu = document.querySelector('[data-sticker-menu]');
const colorMenu = document.querySelector('.color-menu');
const currentSwatch = document.querySelector('.current-swatch');
const pointers = new Map();
const view = { x: 0, y: 0, zoom: 1 };
const LIMIT = 1e12;
const ZOOM_STEP = Math.SQRT2;
let size = { width: 0, height: 0 };
let tool = 'pen', selectedSticker = 'star', color = (colorButtons.find(el => el.getAttribute('aria-pressed') === 'true') || colorButtons[0]).dataset.color;
let active = null, gesture = null, panId = null, space = false, restingAfterPinch = false;
let frame = 0, lastPreview = -Infinity;

function stateChanged(state, count, pending, notice) {
  const connection = byId('connection');
  const text = { connecting: '連線中', online: '已連線', offline: '離線' }[state];
  connection.dataset.state = state;
  connection.textContent = notice || (pending && state !== 'online' ? text + '，' + pending + ' 筆待同步' : text);
  byId('presence').textContent = count == null ? '—' : String(count);
}
const network = connectBoard({
  stateChanged,
  setCoverage: box => renderer.setCoverage?.(box),
  addStrokes: strokes => renderer.addStrokes(strokes),
  setPreview: (id, stroke) => renderer.setPreview(id, stroke)
});

function limit(n, min, max) { return Math.max(min, Math.min(max, n)); }

function updateView() {
  const { width, height } = size;
  view.x = limit(view.x, -LIMIT, LIMIT - width / view.zoom);
  view.y = limit(view.y, -LIMIT, LIMIT - height / view.zoom);
  // Pass by value: the worker and the immediate overlay share this transform.
  renderer.setView({ ...view });
  network.setViewport([view.x, view.y, view.x + width / view.zoom, view.y + height / view.zoom]);
  byId('zoom-value').textContent = Math.round(view.zoom * 100) + '%';
  const coords = byId('coordinates');
  if (coords) coords.textContent = Math.round(view.x + width / (2 * view.zoom)) + ', ' + Math.round(view.y + height / (2 * view.zoom));
  let spacing = 28 * view.zoom;
  while (spacing < 16) spacing *= 2;
  while (spacing > 32) spacing /= 2;
  board.style.setProperty('--grid-size', spacing + 'px');
  board.style.setProperty('--grid-x', (-view.x * view.zoom % spacing) + 'px');
  board.style.setProperty('--grid-y', (-view.y * view.zoom % spacing) + 'px');
  byId('zoom-out').disabled = view.zoom <= .0625;
  byId('zoom-in').disabled = view.zoom >= 16;
}
function queueView() {
  if (!frame) frame = requestAnimationFrame(() => { frame = 0; updateView(); });
}
function resize() {
  const width = board.clientWidth, height = board.clientHeight;
  if (!width || !height) return;
  view.x += (size.width - width) / (2 * view.zoom);
  view.y += (size.height - height) / (2 * view.zoom);
  size = { width, height };
  renderer.resize(width, height);
  updateView();
}
if (window.ResizeObserver) new ResizeObserver(resize).observe(board);
window.addEventListener('resize', resize);
resize();

function world(point) {
  return {
    x: view.x + point.x / view.zoom,
    y: view.y + point.y / view.zoom
  };
}
function local(event, rect) {
  return { x: event.clientX - rect.left, y: event.clientY - rect.top };
}
function zoomAt(point, zoom, anchor = world(point)) {
  view.zoom = limit(zoom, .0625, 16);
  view.x = anchor.x - point.x / view.zoom;
  view.y = anchor.y - point.y / view.zoom;
  queueView();
}
function center() { return { x: size.width / 2, y: size.height / 2 }; }
function home() {
  zoomAt(center(), 1, { x: 0, y: 0 });
}
function pointerStyle() {
  board.dataset.tool = space ? 'pan' : tool;
  board.dataset.panning = String(panId != null || !!gesture);
}
function selectTool(next) {
  tool = next;
  for (const button of toolButtons) button.setAttribute('aria-pressed', String(button.dataset.tool === tool));
  for (const menu of toolMenus) menu.dataset.active = String(toolButtons.some(button => button.dataset.tool === tool && menu.contains(button)));
  stickerMenu.dataset.active = String(tool === 'sticker');
  for (const menu of [...toolMenus, stickerMenu, colorMenu]) menu.open = false;
  pointerStyle();
}
for (const button of toolButtons) button.addEventListener('click', () => selectTool(button.dataset.tool));
selectTool('pen');
for (const button of stickerButtons) button.addEventListener('click', () => {
  selectedSticker = button.dataset.sticker;
  for (const option of stickerButtons) option.setAttribute('aria-pressed', String(option === button));
  selectTool('sticker');
});
function selectColor(next) {
  color = next;
  const selected = colorButtons.find(button => button.dataset.color === color);
  for (const button of colorButtons) button.setAttribute('aria-pressed', String(button === selected));
  currentSwatch.className = 'current-swatch ' + [...selected.classList].filter(name => name !== 'swatch').join(' ');
  colorMenu.open = false;
}
for (const button of colorButtons) button.addEventListener('click', () => selectColor(button.dataset.color));
selectColor(color);
function applyWidth() {
  byId('width-value').textContent = widthInput.value + ' px';
  widthInput.setAttribute('aria-valuetext', widthInput.value + ' 像素');
}
widthInput.addEventListener('input', applyWidth);
applyWidth();
document.addEventListener('pointerdown', event => {
  if (settings.open && !settings.contains(event.target)) settings.open = false;
  for (const menu of [...toolMenus, stickerMenu, colorMenu]) {
    if (menu.open && !menu.contains(event.target)) menu.open = false;
  }
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && settings.open) {
    settings.open = false;
    settings.querySelector('summary').focus();
  }
  if (event.key === 'Escape') {
    const openMenu = [...toolMenus, stickerMenu, colorMenu].find(menu => menu.open);
    if (openMenu) {
      openMenu.open = false;
      openMenu.querySelector('summary').focus();
    }
  }
});
try {
  const saved = localStorage.getItem('pjmi-whiteboard-quality');
  if (['auto', 'high', 'economy'].includes(saved)) qualityInput.value = saved;
} catch { /* Private browsing may deny storage. */ }
function applyQuality() {
  renderer.setQuality(qualityInput.value);
}
qualityInput.addEventListener('change', () => {
  applyQuality();
  try { localStorage.setItem('pjmi-whiteboard-quality', qualityInput.value); } catch {}
});
applyQuality();
byId('zoom-in').addEventListener('click', () => zoomAt(center(), view.zoom * ZOOM_STEP));
byId('zoom-out').addEventListener('click', () => zoomAt(center(), view.zoom / ZOOM_STEP));
byId('home').addEventListener('click', home);

function newId() {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, n => n.toString(16).padStart(2, '0')).join('');
}
function inkPoint(point) {
  const { x, y } = world(point);
  return [Math.round(limit(x, -LIMIT, LIMIT) * 64) / 64, Math.round(limit(y, -LIMIT, LIMIT) * 64) / 64];
}
function startStroke(id, point) {
  if (!network.canDraw()) return;
  const shape = ['line', 'rect', 'ellipse', 'triangle'].includes(tool);
  const kind = tool === 'eraser' ? 'erase' : shape ? tool : undefined;
  const stroke = { id: newId(), color, width: Number(widthInput.value) * (kind === 'erase' ? 4 : 1), points: [inkPoint(point)] };
  if (kind) stroke.kind = kind;
  if (shape) stroke.points.push(stroke.points[0]);
  active = { id, stroke, start: point, traveled: 0, shape };
  preview();
}
function placeSticker(point) {
  if (!network.canDraw()) return;
  const stroke = { id: newId(), color, width: 4, points: [inkPoint(point)], kind: 'sticker', sticker: selectedSticker, size: 64 };
  active = { id: point.id, stroke, start: point, traveled: 0, sticker: true };
  preview();
}
function preview() {
  const { stroke } = active;
  renderer.queuePreview(stroke);
  const now = performance.now();
  if (now - lastPreview >= 95) {
    network.preview(stroke);
    lastPreview = now;
  }
}
function endStroke(cancel = false) {
  if (!active) return;
  const { stroke } = active;
  active = null;
  if (cancel) {
    renderer.setPreview(stroke.id, null);
    network.cancel(stroke.id);
  } else {
    renderer.setPreview(stroke.id, stroke);
    network.commit(stroke);
  }
}
function extend(point, force = false) {
  if (!active || active.sticker) return;
  const p = inkPoint(point), stroke = active.stroke;
  const previous = stroke.points[stroke.points.length - 1];
  const distance = Math.hypot(p[0] - previous[0], p[1] - previous[1]) * view.zoom;
  if (distance === 0 || (!force && distance < .65)) return;
  if (active.shape) {
    active.traveled = Math.hypot(p[0] - stroke.points[0][0], p[1] - stroke.points[0][1]) * view.zoom;
    active.stroke.points = [stroke.points[0], p];
    return;
  }
  active.traveled += distance;
  if (stroke.points.length >= 256) {
    renderer.setPreview(stroke.id, stroke);
    network.commit(stroke);
    if (!network.canDraw()) {
      active = null;
      return;
    }
    active.stroke = { ...stroke, id: newId(), points: [previous] };
  }
  active.stroke.points.push(p);
}
function touchList() {
  return [...pointers.entries()].filter(([, p]) => p.kind === 'touch');
}
function between(a, b) {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}
function startPinch() {
  const [[first, a], [second, b]] = touchList();
  // A second finger commonly lands just after the first. Remove that initial
  // tap so starting a pinch doesn't pepper the shared board with stray dots.
  if (active) endStroke(active.traveled < 5);
  gesture = { first, second, anchor: world(between(a, b)), distance: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)), zoom: view.zoom };
  panId = null;
  restingAfterPinch = true;
  pointerStyle();
}
board.addEventListener('pointerdown', event => {
  if (event.button !== 0 && event.button !== 1) return;
  if (event.pointerType === 'touch' && [...pointers.values()].some(p => p.kind === 'pen')) return;
  if (event.pointerType === 'pen' && touchList().length) {
    if (active) endStroke(active.traveled < 5);
    for (const [id] of touchList()) pointers.delete(id);
    gesture = null;
    panId = null;
    restingAfterPinch = false;
  }
  event.preventDefault();
  board.focus({ preventScroll: true });
  try { board.setPointerCapture(event.pointerId); } catch {}
  const point = local(event, board.getBoundingClientRect()), id = event.pointerId;
  pointers.set(id, { ...point, kind: event.pointerType });
  if (touchList().length >= 2) {
    if (!gesture) startPinch();
  } else if (!active && panId == null && !gesture) {
    if (tool === 'pan' || space || event.button === 1 || restingAfterPinch) {
      panId = id;
      pointerStyle();
    } else if (tool === 'sticker') placeSticker({ ...point, id });
    else startStroke(id, point);
  }
});

board.addEventListener('pointermove', event => {
  const previous = pointers.get(event.pointerId);
  if (!previous) return;
  const rect = board.getBoundingClientRect(), point = local(event, rect);
  pointers.set(event.pointerId, { ...point, kind: previous.kind });
  if (gesture) {
    const a = pointers.get(gesture.first), b = pointers.get(gesture.second);
    if (a && b) zoomAt(between(a, b), gesture.zoom * Math.hypot(a.x - b.x, a.y - b.y) / gesture.distance, gesture.anchor);
  } else if (panId === event.pointerId) {
    view.x -= (point.x - previous.x) / view.zoom;
    view.y -= (point.y - previous.y) / view.zoom;
    queueView();
  } else if (active?.id === event.pointerId) {
    if (!active.shape && !active.sticker) for (const sample of event.getCoalescedEvents?.() || []) extend(local(sample, rect));
    extend(point);
    if (active && !active.sticker) preview();
  }
});

function endPointer(event) {
  if (!pointers.has(event.pointerId)) return;
  const id = event.pointerId;
  if (active?.id === id) {
    const tinyShape = active.shape && event.type === 'pointerup' && active.traveled < 1;
    if (event.type === 'pointerup' && !tinyShape && !active.sticker) extend(local(event, board.getBoundingClientRect()), true);
    endStroke(tinyShape || event.type !== 'pointerup' && (active?.traveled ?? 0) < 1);
  }
  pointers.delete(id);
  if (panId === id) panId = null;
  if (gesture && (id === gesture.first || id === gesture.second)) {
    gesture = null;
    const touches = touchList();
    if (touches.length >= 2) startPinch();
    else if (touches.length) panId = touches[0][0];
  }
  if (!pointers.size) restingAfterPinch = false;
  pointerStyle();
}
for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) board.addEventListener(name, endPointer);
board.addEventListener('contextmenu', event => event.preventDefault());
board.addEventListener('wheel', event => {
  event.preventDefault();
  if (active || gesture) return;
  const units = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? size.height : 1;
  if (event.shiftKey) {
    view.x += (event.deltaX || event.deltaY) * units / view.zoom;
    queueView();
  } else zoomAt(local(event, board.getBoundingClientRect()), view.zoom * Math.exp(-limit(event.deltaY * units, -600, 600) * (event.ctrlKey ? .01 : .002)));
}, { passive: false });
// iOS Safari also emits native page gesture events independently of pointers.
for (const name of ['gesturestart', 'gesturechange']) board.addEventListener(name, event => event.preventDefault(), { passive: false });

function textOrControl(element) {
  return element instanceof Element && !!element.closest('input,select,textarea,button,a,summary,dialog,[contenteditable=true]');
}
window.addEventListener('keydown', event => {
  if (textOrControl(event.target) || event.ctrlKey || event.metaKey || event.altKey || active || document.querySelector('dialog[open]')) return;
  const key = event.key.toLowerCase();
  if (key === ' ') { space = true; pointerStyle(); }
  else if (key === 'p' || key === 'b') selectTool('pen');
  else if (key === 'h' || key === 'v') selectTool('pan');
  else if (key === 'e') selectTool('eraser');
  else if (key === 'l') selectTool('line');
  else if (key === 'r') selectTool('rect');
  else if (key === 'o') selectTool('ellipse');
  else if (key === 't') selectTool('triangle');
  else if (key === 's') selectTool('sticker');
  else if (key === '+' || key === '=') zoomAt(center(), view.zoom * ZOOM_STEP);
  else if (key === '-') zoomAt(center(), view.zoom / ZOOM_STEP);
  else if (key === '0') home();
  else if (['arrowleft','arrowright','arrowup','arrowdown'].includes(key)) {
    const step = (event.shiftKey ? 240 : 64) / view.zoom;
    view.x += (key === 'arrowleft' ? -step : key === 'arrowright' ? step : 0);
    view.y += (key === 'arrowup' ? -step : key === 'arrowdown' ? step : 0);
    queueView();
  } else return;
  event.preventDefault();
});
window.addEventListener('keyup', event => {
  if (event.key === ' ') { space = false; pointerStyle(); }
});
function releaseInput() {
  if (active) endStroke();
  pointers.clear();
  gesture = panId = null;
  space = restingAfterPinch = false;
  pointerStyle();
}
window.addEventListener('blur', releaseInput);
window.addEventListener('pagehide', releaseInput);
