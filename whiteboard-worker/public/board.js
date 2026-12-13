import { robotLines } from './robot-lines.js';
import { traceBitmap } from './image-size.js?v=20261213-resize2';
import { drawStroke } from './render-core.js';
import { createOverview } from './overview.js';
import { connectBoard } from './network.js?v=group1';
import { createRenderer } from './render.js';

const byId = id => document.getElementById(id);
const board = byId('board');
const renderer = createRenderer(byId('ink'), byId('preview'), () => network.invalidateCoverage());
const widthInput = byId('width');
const qualityInput = byId('quality');
const settings = document.querySelector('.settings');
const toolButtons = [...document.querySelectorAll('button[data-tool]')];
const stickerButtons = [...document.querySelectorAll('button[data-sticker]')];
const identity = {token:newId()};
try {
  identity.token = localStorage.boardToken || identity.token;
  localStorage.boardToken = identity.token;
  identity.color = localStorage.boardColor;
} catch {}
const peers = new Map();
const map = byId('map'), ctx = map.getContext('2d');
const overview = createOverview();
let mapScale = 1, mapTimer, mapX=0, mapY=0;
function refreshMap() {
  if (mapTimer) return;
  mapTimer = setTimeout(() => {
    mapTimer = null;
    const w = size.width/view.zoom, h = size.height/view.zoom;
    const x = view.x+w/2, y = view.y+h/2;
    const bounds=overview.bounds;
    let left=Math.min(view.x,bounds?.left ?? view.x);
    let right=Math.max(view.x+w,bounds?.right ?? view.x+w);
    let top=Math.min(view.y,bounds?.top ?? view.y);
    let bottom=Math.max(view.y+h,bounds?.bottom ?? view.y+h);
    for (const {box:[a,b,c,d]} of peers.values()) {
      left=Math.min(left,(a+c)/2); right=Math.max(right,(a+c)/2);
      top=Math.min(top,(b+d)/2); bottom=Math.max(bottom,(b+d)/2);
    }
    mapX=(left+right)/2; mapY=(top+bottom)/2;
    mapScale=Math.min(294/(right-left),166/(bottom-top));
    ctx.clearRect(0,0,320,192);
    ctx.save(); ctx.translate(160,96);
    overview.paint(ctx,mapX,mapY,mapScale);
    const rw=Math.max(8,w*mapScale), rh=Math.max(8,h*mapScale);
    const rect=[(x-mapX)*mapScale-rw/2,(y-mapY)*mapScale-rh/2,rw,rh];
    ctx.strokeStyle='#fff';ctx.lineWidth=5;ctx.strokeRect(...rect);
    ctx.strokeStyle='#0d7377';ctx.lineWidth=2.5;ctx.strokeRect(...rect);
    for(const {box:[a,b,c,d],color:tint} of peers.values()){
      ctx.fillStyle=tint||'#58696e';ctx.beginPath();ctx.arc(((a+c)/2-mapX)*mapScale,((b+d)/2-mapY)*mapScale,5,0,Math.PI*2);ctx.fill();
    }
    ctx.restore();
  },100);
}
const mapToggle=byId('map-toggle');
function expandMap(open) {
  map.parentElement.classList.toggle('expanded',open);
  mapToggle.setAttribute('aria-expanded',String(open));
  mapToggle.textContent=open?'收合全局圖':'放大全局圖';
  map.width=open?960:320;
  map.height=open?576:192;
  const ratio=map.width/320;
  ctx.setTransform(ratio,0,0,ratio,0,0);
  refreshMap();
}
mapToggle.onclick=()=>expandMap(mapToggle.getAttribute('aria-expanded')==='false');
map.onclick = e => {
  const rect=map.getBoundingClientRect();
  const x = (e.clientX-rect.left)*320/rect.width-160;
  const y = (e.clientY-rect.top)*192/rect.height-96;
  let target = {x:mapX+x/mapScale,y:mapY+y/mapScale}, distance = 20;
  for (const {box:[a,b,c,d]} of peers.values()) {
    const point = {x:(a+c)/2,y:(b+d)/2};
    const delta = Math.hypot((point.x-mapX)*mapScale-x,(point.y-mapY)*mapScale-y);
    if (delta < distance) { target = point; distance = delta; }
  }
  zoomAt(center(),view.zoom,target);
  if (map.width>320) expandMap(false);
};
const toolMenus = [...document.querySelectorAll('[data-tool-menu]')];
const stickerMenu = document.querySelector('[data-sticker-menu]');

const currentSwatch = document.querySelector('.current-swatch');
const pointers = new Map();
const view = { x: 0, y: 0, zoom: 1 };
const LIMIT = 1e12;
const ZOOM_STEP = Math.SQRT2;
let size = { width: 0, height: 0 };
let tool = 'pen', selectedSticker = 'star', color = identity.color || '#0d7377';
let active = null, gesture = null, panId = null, space = false, restingAfterPinch = false;
let frame = 0, lastPreview = -Infinity;

function stateChanged(state, count, pending, notice) {
  const connection = byId('connection');
  const text = { connecting: '連線中', online: '已連線', offline: '離線' }[state];
  connection.dataset.state = state;
  connection.textContent = notice || (pending && state !== 'online' ? text + '，' + pending + ' 筆待同步' : text);
  byId('presence').textContent = count == null ? '—' : String(count);
}
const gate=byId('gate'), clock=byId('clock');
let visitor=newId(), countdown, deadline=0;
try {
  visitor=localStorage.boardVisitor || visitor;
  localStorage.boardVisitor=visitor;
} catch {}
gate.oncancel=e=>e.preventDefault();
gate.showModal();
byId('rejoin').onclick=()=>{
  onSeat({type:'connecting'});
  network.rejoin();
};
function onSeat({type,position,remaining,reason,reset}) {
  clearInterval(countdown);
  if(type==='admitted') {
    gate.close();
    if(!identity.color && !chooser.open) chooser.showModal();
    deadline=Date.now()+remaining;
    function tick(){
      const secs=Math.max(0,Math.ceil((deadline-Date.now())/1000));
      clock.textContent=Math.floor(secs/60)+':'+String(secs%60).padStart(2,'0');
      if(!secs) { clearInterval(countdown); network.endTurn(); }
    }
    countdown=setInterval(tick,500);
    tick();
    return;
  }
  clock.textContent='';
  if(active) endStroke(true);
  stopRobot();
  bot.close();
  chooser.close();
  const retry=type==='expired'||type==='duplicate';
  byId('rejoin').hidden=!retry;
  byId('seat-title').textContent=type==='maintenance'?(reason==='entry'?'暫停入場':'白板已自動鎖定'):type==='waiting'?'排隊第 '+position+' 位':
    type==='expired'?'本輪時間已到':type==='duplicate'?'此瀏覽器已有白板頁面':'正在重新連線';
  const resume=type==='maintenance' ? new Date(reset || Date.now()+remaining).toLocaleString('zh-TW',
    {timeZone:'Asia/Taipei',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false}) : '';
  const cause=reason==='entry'?'為保留線上使用者的繪圖額度，暫停新入場。':
    reason==='writes'?'已達每日寫入保護上限。':'已達每日讀取保護上限。';
  byId('seat-info').textContent=type==='maintenance'?cause+'台灣時間 '+resume+' 後會自動重連。':type==='waiting'?'目前 10 人已滿。輪到你時會自動進場，從入場開始計時 5 分鐘。':
    type==='duplicate'?'請回到原頁面，或先關閉原頁面再排隊。':
    type==='expired'?'已釋出名額。想繼續畫，可以回到隊尾。':'網路恢復後會自動嘗試入場。';
  if(type==='maintenance' && reason==='manual') {
    byId('seat-title').textContent='管理員已鎖定白板';
    byId('seat-info').textContent='管理員已暫停開放。每隔約 2 分鐘會自動嘗試連線，也可在重新開放後重新整理。';
  }
  if(!gate.open) gate.showModal();
}
const network = connectBoard({
  visitor,onSeat,
  onRobotError(id) {
    if (id!==currentJob) return;
    stopRobot();
    estimate.textContent='伺服器未接受這次繪圖，已停止。請確認連線後再試。';
    if (!bot.open) bot.showModal();
  },
  onMapInk(mark) { overview.add(mark); refreshMap(); },
  onQuota(left) {
    byId('quota').textContent = '此 IP 今日剩餘 '+left+' / 10 次';
  },
  resetBoard() {
    stopRobot();
    active = null;
    overview.clear();
    refreshMap();
    renderer.clearHistory();
  },
  identity, onColor:selectColor,
  onLocation(data) {
    if (!data) peers.clear();
    else if (data.box) peers.set(data.id,data);
    else peers.delete(data.id);
    refreshMap();
  },
  stateChanged,
  setCoverage: box => renderer.setCoverage?.(box),
  addStrokes: strokes => renderer.addStrokes(strokes),
  setPreview: (id, stroke) => renderer.setPreview(id, stroke)
});

function limit(n, min, max) { return Math.max(min, Math.min(max, n)); }

const compactBoard=matchMedia('(max-width:600px), (max-height:520px)');
const grid=document.createElement('div');
grid.className='board-grid';
board.prepend(grid);
function updateView() {
  refreshMap();
  const { width, height } = size;
  view.x = limit(view.x, -LIMIT, LIMIT - width / view.zoom);
  view.y = limit(view.y, -LIMIT, LIMIT - height / view.zoom);
  // Pass by value: the worker and the immediate overlay share this transform.
  renderer.setView({ ...view });
  network.setViewport([view.x, view.y, view.x + width / view.zoom, view.y + height / view.zoom],view.zoom);
  const label=Math.round(view.zoom*100)+'%';
  if (byId('zoom-value').textContent!==label) byId('zoom-value').textContent=label;
  const coords = byId('coordinates');
  if (coords && !compactBoard.matches) coords.textContent = Math.round(view.x + width / (2 * view.zoom)) + ', ' + Math.round(view.y + height / (2 * view.zoom));
  let spacing = 28 * view.zoom;
  while (spacing < 16) spacing *= 2;
  while (spacing > 32) spacing /= 2;
  const gx=(-view.x*view.zoom%spacing+spacing)%spacing-spacing;
  const gy=(-view.y*view.zoom%spacing+spacing)%spacing-spacing;
  grid.style.transform='translate3d('+gx+'px,'+gy+'px,0) scale('+(spacing/16)+')';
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
  for (const menu of [...toolMenus, stickerMenu]) menu.open = false;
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
  identity.color = color = next;
  currentSwatch.style.backgroundColor = color;
  try { localStorage.boardColor = color; } catch {}
  refreshMap();
}
const chooser = byId('choose');
chooser.oncancel = e => e.preventDefault();
chooser.querySelector('form').onsubmit = () => {
  selectColor(byId('shade').value);
  network.identify();
};
if (identity.color) selectColor(identity.color);

function applyWidth() {
  byId('width-value').textContent = widthInput.value + ' px';
  widthInput.setAttribute('aria-valuetext', widthInput.value + ' 像素');
}
widthInput.addEventListener('input', applyWidth);
applyWidth();
document.addEventListener('pointerdown', event => {
  if (settings.open && !settings.contains(event.target)) settings.open = false;
  for (const menu of [...toolMenus, stickerMenu]) {
    if (menu.open && !menu.contains(event.target)) menu.open = false;
  }
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && settings.open) {
    settings.open = false;
    settings.querySelector('summary').focus();
  }
  if (event.key === 'Escape') {
    const openMenu = [...toolMenus, stickerMenu].find(menu => menu.open);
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
  if (now - lastPreview >= 50) {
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
  if (placing && event.button === 0) {
    drawRobot(point);
    return;
  }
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

// Image tracing stays local. Only ordinary, rate-limited strokes leave this tab.
const bot = byId('bot'), sample = byId('sample'), sampleCtx = sample.getContext('2d');
const photo = byId('photo'), place = byId('place'), estimate = byId('estimate');
const job = byId('job'), progress = byId('progress');
let paths = [], source, tracer, placing = false, robotTimer, selection = 0;
let runId=0, currentJob, robotStroke;
byId('robot').onclick = () => {
  network.quota();
  bot.showModal();
};
byId('dismiss').onclick = () => bot.close();
function stopRobot() {
  if (robotStroke) {
    renderer.setPreview(robotStroke,null);
    network.cancel(robotStroke);
    robotStroke=null;
  }
  currentJob=null;
  runId++;
  clearInterval(robotTimer);
  placing = false;
  job.hidden = true;
  byId('robot').disabled = false;
}
byId('stop').onclick = stopRobot;
window.addEventListener('pagehide',stopRobot);
window.addEventListener('keydown', e => {
  if (e.key === 'Escape' && !job.hidden) stopRobot();
});
const mode=byId('robot-mode');
mode.onchange=()=>{
  byId('mode-help').textContent=mode.value==='outline'
    ? '只畫輪廓，省去填色筆跡。切換預覽不扣次數。'
    : '先畫輪廓，再依原圖取色，用斜線分區上色。切換預覽不扣次數。';
  trace();
};
function trace() {
  if (!source) return;
  tracer?.terminate();
  place.disabled = true;
  paths=[];
  sampleCtx.clearRect(0,0,sample.width,sample.height);
  estimate.textContent = mode.value==='outline'?'正在勾勒輪廓…':'正在取色與填色…';
  const worker=tracer=new Worker('./trace-worker.js?v=outline2');
  worker.onerror = () => {
    if(worker===tracer) estimate.textContent='無法產生預覽，請重新選圖。';
    worker.terminate();
  };
  worker.onmessage = ({data}) => {
    if(worker!==tracer) return;
    worker.terminate();
    paths = data;
    const {w,h,resized} = source;
    sample.width=w;
    sample.height=h;
    sample.style.maxHeight='38dvh';
    sample.style.objectFit='contain';
    for(const line of paths) drawStroke(sampleCtx,line,{x:0,y:0});
    place.disabled = !paths.length;
    estimate.textContent = paths.length ? (resized?'已等比例縮小至 '+w+' × '+h+' px。':'')+paths.length+' 筆，約 '+Math.ceil(paths.length*.10)+' 秒。停止後保留已畫的部分。' : '找不到清楚的圖案，請換圖或切換模式。';
  };
  worker.postMessage({...source,mode:mode.value});
}

photo.onchange = async () => {
  const id = ++selection, file = photo.files[0];
  tracer?.terminate();
  tracer=null;
  source = null;
  paths=[];
  place.disabled = true;
  sampleCtx.clearRect(0,0,sample.width,sample.height);
  if (!file || !['image/png','image/jpeg','image/webp'].includes(file.type)) {
    estimate.textContent = '請選擇 PNG、JPEG 或 WebP。';
    return;
  }
  estimate.textContent = '讀取圖片中…';
  let bitmap;
  try {
    const decoded=await traceBitmap(file);
    bitmap=decoded.bitmap;
    if(selection!==id) return;
    const k = Math.min(1,768/Math.max(bitmap.width,bitmap.height));
    const canvas = document.createElement('canvas');
    const w = canvas.width = Math.max(1,Math.round(bitmap.width*k));
    const h = canvas.height = Math.max(1,Math.round(bitmap.height*k));
    const c = canvas.getContext('2d');
    c.imageSmoothingQuality = 'high';
    c.drawImage(bitmap,0,0,w,h);
    source = {w,h,resized:decoded.resized,pixels:c.getImageData(0,0,w,h).data};
    trace();
  } catch(error) {
    if(id===selection) estimate.textContent=error.message==='Pixel limit'
      ? '圖片超過 6,400 萬像素，為避免裝置記憶體不足，請換一張較小的圖片。'
      : '無法讀取圖片，請換一張圖。';
  }
  finally { bitmap?.close?.(); }
};
place.onclick = () => {
  bot.close();
  placing = true;
  byId('robot').disabled = true;
  job.hidden = false;
  progress.textContent = '點選畫布，指定圖案中心';
};
async function drawRobot(point) {
  placing = false;
  const {x,y} = world(point), {w,h} = source;
  const scale = Number(byId('scale').value)*Math.min(size.width/w,size.height/h)/view.zoom;

  const precision = view.zoom > 1 ? 1000 : 100;
  const coord = v => Math.round(limit(v,-LIMIT,LIMIT)*precision)/precision;
  const run=++runId;
  const lines=robotLines(paths,([u,v])=>[coord(x+(u-w/2)*scale),coord(y+(v-h/2)*scale)],
    width=>limit(width*scale,mode.value==='outline'?Math.max(.25,1/view.zoom):.25,128));
  progress.textContent='確認今日額度…';
  const reply=await network.startRobot([...new Set(lines.map(line=>line.color))],lines.length);
  if (run!==runId) return;
  if (!reply.job) {
    stopRobot();
    estimate.textContent=reply.paused?'為保留手繪額度，自動畫暫停，請稍後再試。每日早上 8 點重算。':reply.left===0?'今日額度已用完，請明天再試。':'尚未連線，請稍後重試。';
    bot.showModal();
    return;
  }
  currentJob=reply.job;
  let i = 0, stroke, phase=0;
  function step() {
    if (i===lines.length) {
      if (!network.jobPending(reply.job)) stopRobot();
      else progress.textContent='正在確認儲存…';
      return;
    }
    if (!network.robotReady()) {
      progress.textContent = '等待同步 · '+i+' / '+lines.length;
      return;
    }
    if (!stroke) {
      const line=lines[i];
      stroke={...line,id:reply.job.startsWith('b_')?reply.job+'_'+i:newId()};
      robotStroke=stroke.id;
      phase=0;
    }
    phase++;
    if (phase<2) {
      const end=2*Math.ceil(stroke.points.length/4);
      const partial={...stroke,points:stroke.points.slice(0,end)};
      renderer.setPreview(stroke.id,partial);
      if (stroke.points.length<300) network.preview(partial,reply.job);
      return;
    }
    renderer.setPreview(stroke.id,stroke);
    network.commit(stroke,reply.job);
    robotStroke=null;
    stroke=null;
    progress.textContent = '繪製中 '+(++i)+' / '+lines.length;

  }
  robotTimer = setInterval(step,50);
  step();
}
