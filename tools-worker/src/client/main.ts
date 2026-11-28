import QRCode from 'qrcode';
import { compressPdfInBrowser, type PdfCompressionPreset } from '../lib/pdf-compress';
import { analyzeText, fullWidthToHalfWidth, normalizeSpaces, stripBlankLines } from '../lib/text-metrics';
import { toTraditionalChineseCurrency } from '../lib/twd-words';
import {
  formatRocDate,
  LEGAL_GRID_COLS,
  LEGAL_LETTER_TEMPLATES,
  paginateLegalLetterText,
} from '../lib/legal-letter-grid';
import { buildQrPayload, type QrMode } from '../lib/qr-payload';
import { playChime } from './audio';

type ToolId =
  | 'pdf'
  | 'timer'
  | 'stopwatch'
  | 'pomodoro'
  | 'text-counter'
  | 'legal-letter'
  | 'receipt'
  | 'qrcode';

type ToolMeta = {
  id: ToolId;
  title: string;
  keywords: string;
};

const TOOLS: ToolMeta[] = [
  { id: 'pdf', title: 'PDF 壓縮', keywords: 'pdf compress 壓縮 減肥 縮小' },
  { id: 'timer', title: '計時器', keywords: 'timer countdown 倒數 計時' },
  { id: 'stopwatch', title: '碼錶', keywords: 'stopwatch lap 分圈 碼錶' },
  { id: 'pomodoro', title: '蕃茄鐘', keywords: 'pomodoro focus 番茄 蕃茄 專注' },
  { id: 'text-counter', title: '文字計數', keywords: 'text word count 字數 統計 文字' },
  { id: 'legal-letter', title: '存證信函產生器', keywords: 'legal letter post 存證信函 郵局' },
  { id: 'receipt', title: '收據產生器', keywords: 'receipt invoice 收據 免用統一發票 國字大寫' },
  { id: 'qrcode', title: 'QR Code 產生器', keywords: 'qr qrcode wifi 條碼 二維碼' },
];

const DEFAULT_PAGE_TITLE = 'PJMI 小工具箱 · tools.pjmi.dpdns.org';

const byId = <T extends HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing element #${id}`);
  return el as T;
};

const escapeHtml = (value: string): string =>
  value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');

const formatBytes = (bytes: number): string => {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
};

const formatTimerClock = (totalSeconds: number): string => {
  const clamped = Math.max(0, Math.ceil(totalSeconds));
  const hrs = Math.floor(clamped / 3600);
  const mins = Math.floor((clamped % 3600) / 60);
  const secs = clamped % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return hrs > 0 ? `${pad(hrs)}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
};

const formatStopwatchClock = (ms: number): string => {
  const clamped = Math.max(0, Math.floor(ms));
  const totalSec = Math.floor(clamped / 1000);
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  const cs = Math.floor((clamped % 1000) / 10);
  const pad = (n: number) => String(n).padStart(2, '0');
  const base = `${pad(mins)}:${pad(secs)}.${pad(cs)}`;
  return hrs > 0 ? `${pad(hrs)}:${base}` : base;
};

const todayIso = (): string => {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

// ============================================================================
// Tool Navigation & N13 Command Palette (⌘K)
// ============================================================================
let activeTool: ToolId = 'pdf';

function resolveInitialTool(): ToolId {
  const hashId = window.location.hash.replace(/^#/, '');
  const pathId = window.location.pathname.replace(/^\/+|\/+$/g, '');
  const candidate = (hashId || pathId) as ToolId;
  return TOOLS.some((t) => t.id === candidate) ? candidate : 'pdf';
}

function switchTool(toolId: ToolId, updateUrl = true): void {
  activeTool = toolId;
  document.querySelectorAll<HTMLButtonElement>('.tool-tab').forEach((btn) => {
    btn.setAttribute('aria-selected', btn.dataset.tool === toolId ? 'true' : 'false');
  });
  document.querySelectorAll<HTMLElement>('.tool-panel').forEach((panel) => {
    panel.classList.toggle('is-active', panel.id === `panel-${toolId}`);
  });
  if (updateUrl) {
    window.history.replaceState(null, '', `#${toolId}`);
  }
}

function initNavigationAndCmdK(): void {
  switchTool(resolveInitialTool(), false);

  document.querySelectorAll<HTMLButtonElement>('.tool-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.tool as ToolId | undefined;
      if (id) switchTool(id);
    });
  });

  window.addEventListener('hashchange', () => {
    switchTool(resolveInitialTool(), false);
  });

  const dialog = byId<HTMLDialogElement>('cmdk-dialog');
  const trigger = byId<HTMLButtonElement>('cmdk-trigger');
  const input = byId<HTMLInputElement>('cmdk-input');
  const list = byId<HTMLDivElement>('cmdk-list');

  let selectedIndex = 0;
  let filtered: ToolMeta[] = [...TOOLS];

  const renderList = () => {
    const query = input.value.trim().toLowerCase();
    filtered = TOOLS.filter(
      (tool) =>
        tool.title.toLowerCase().includes(query) ||
        tool.id.toLowerCase().includes(query) ||
        tool.keywords.toLowerCase().includes(query),
    );
    if (selectedIndex >= filtered.length) selectedIndex = 0;
    if (filtered.length === 0) {
      list.innerHTML = `<div class="cmdk__item">找不到符合的工具</div>`;
      return;
    }
    list.innerHTML = filtered
      .map(
        (tool, idx) => `
          <button class="cmdk__item${idx === selectedIndex ? ' is-selected' : ''}" type="button" data-cmdk-tool="${tool.id}">
            <span>${escapeHtml(tool.title)}</span>
            <span class="tool-tab__meta">${tool.id}</span>
          </button>
        `,
      )
      .join('');
    list.querySelectorAll<HTMLButtonElement>('[data-cmdk-tool]').forEach((item) => {
      item.addEventListener('click', () => {
        const id = item.dataset.cmdkTool as ToolId;
        switchTool(id);
        dialog.close();
      });
    });
  };

  const openCmdK = () => {
    input.value = '';
    selectedIndex = 0;
    renderList();
    dialog.showModal();
    input.focus();
  };

  trigger.addEventListener('click', openCmdK);

  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) dialog.close();
  });

  input.addEventListener('input', () => {
    selectedIndex = 0;
    renderList();
  });

  input.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown' && filtered.length > 0) {
      event.preventDefault();
      selectedIndex = (selectedIndex + 1) % filtered.length;
      renderList();
    } else if (event.key === 'ArrowUp' && filtered.length > 0) {
      event.preventDefault();
      selectedIndex = (selectedIndex - 1 + filtered.length) % filtered.length;
      renderList();
    } else if (event.key === 'Enter' && filtered[selectedIndex]) {
      event.preventDefault();
      switchTool(filtered[selectedIndex].id);
      dialog.close();
    }
  });

  window.addEventListener('keydown', (event) => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      if (dialog.open) dialog.close();
      else openCmdK();
    }
  });
}

// ============================================================================
// 01. PDF 壓縮
// ============================================================================
function initPdfCompressor(): void {
  const dropzone = byId<HTMLLabelElement>('pdf-dropzone');
  const fileInput = byId<HTMLInputElement>('pdf-file');
  const presetSelect = byId<HTMLSelectElement>('pdf-preset');
  const startBtn = byId<HTMLButtonElement>('pdf-start');
  const downloadLink = byId<HTMLAnchorElement>('pdf-download');
  const fileInfo = byId<HTMLParagraphElement>('pdf-file-info');
  const progressTrack = byId<HTMLDivElement>('pdf-progress-track');
  const progressFill = byId<HTMLDivElement>('pdf-progress-fill');
  const statusEl = byId<HTMLDivElement>('pdf-status');
  const statsGrid = byId<HTMLDivElement>('pdf-stats');
  const origSizeEl = byId<HTMLSpanElement>('pdf-orig-size');
  const newSizeEl = byId<HTMLSpanElement>('pdf-new-size');
  const ratioEl = byId<HTMLSpanElement>('pdf-ratio');
  const pagesEl = byId<HTMLSpanElement>('pdf-pages');

  let selectedFile: File | null = null;
  let activeBlobUrl: string | null = null;

  const setStatus = (message: string, tone: 'neutral' | 'success' | 'warning' | 'error' = 'neutral') => {
    statusEl.className = 'status-bar';
    if (tone !== 'neutral') statusEl.classList.add(`is-${tone}`);
    statusEl.innerHTML = `<span>${escapeHtml(message)}</span>`;
  };

  const selectFile = (file: File | null) => {
    selectedFile = file;
    if (activeBlobUrl) {
      URL.revokeObjectURL(activeBlobUrl);
      activeBlobUrl = null;
    }
    downloadLink.classList.add('is-hidden');
    statsGrid.classList.add('is-hidden');
    progressTrack.classList.add('is-hidden');
    progressFill.style.width = '0%';

    if (!file) {
      startBtn.disabled = true;
      fileInfo.textContent = '尚未選擇檔案。';
      setStatus('請先選擇一個 PDF 檔案。');
      return;
    }
    if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) {
      startBtn.disabled = true;
      fileInfo.textContent = '檔案格式不符，請選擇 .pdf 檔案。';
      setStatus('只接受 PDF 格式檔案。', 'error');
      return;
    }
    startBtn.disabled = false;
    fileInfo.textContent = `已選擇：${file.name}（${formatBytes(file.size)}）`;
    setStatus('檔案已就緒，選擇壓縮強度後按「開始壓縮」。');
  };

  fileInput.addEventListener('change', () => {
    selectFile(fileInput.files?.[0] ?? null);
  });

  ['dragenter', 'dragover'].forEach((evt) => {
    dropzone.addEventListener(evt, (e) => {
      e.preventDefault();
      dropzone.classList.add('is-dragover');
    });
  });

  ['dragleave', 'drop'].forEach((evt) => {
    dropzone.addEventListener(evt, (e) => {
      e.preventDefault();
      dropzone.classList.remove('is-dragover');
    });
  });

  dropzone.addEventListener('drop', (e) => {
    const file = e.dataTransfer?.files?.[0] ?? null;
    selectFile(file);
  });

  startBtn.addEventListener('click', async () => {
    if (!selectedFile) return;
    startBtn.disabled = true;
    presetSelect.disabled = true;
    downloadLink.classList.add('is-hidden');
    progressTrack.classList.remove('is-hidden');
    progressFill.style.width = '2%';
    setStatus('正在讀取並準備壓縮 PDF…');

    try {
      const buffer = await selectedFile.arrayBuffer();
      const preset = presetSelect.value as PdfCompressionPreset;
      const result = await compressPdfInBrowser(buffer, preset, ({ page, totalPages }) => {
        const pct = Math.round((page / totalPages) * 95);
        progressFill.style.width = `${pct}%`;
        setStatus(`正在本機處理第 ${page} / ${totalPages} 頁…`);
      });

      progressFill.style.width = '100%';
      if (activeBlobUrl) URL.revokeObjectURL(activeBlobUrl);
      const outputBytes = new Uint8Array(result.bytes);
      const outBlob = new Blob([outputBytes.buffer], { type: 'application/pdf' });
      activeBlobUrl = URL.createObjectURL(outBlob);

      const baseName = selectedFile.name.replace(/\.pdf$/i, '');
      downloadLink.href = activeBlobUrl;
      downloadLink.download = `${baseName}-compressed.pdf`;
      downloadLink.classList.remove('is-hidden');

      statsGrid.classList.remove('is-hidden');
      origSizeEl.textContent = formatBytes(result.originalBytes);
      newSizeEl.textContent = formatBytes(result.compressedBytes);
      ratioEl.textContent = result.wasLarger ? `+${Math.abs(result.ratioPercent)}%` : `-${result.ratioPercent}%`;
      pagesEl.textContent = `${result.pageCount} 頁`;

      if (result.wasLarger) {
        setStatus('此原檔可能為純文字向量 PDF，轉檔後反而較大；可嘗試「極限壓縮」或保留原檔。', 'warning');
      } else {
        setStatus(`壓縮完成！體積減少 ${result.ratioPercent}%，可直接下載。`, 'success');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'PDF 解析或壓縮失敗（可能受密碼保護）';
      setStatus(`無法壓縮：${msg}`, 'error');
    } finally {
      startBtn.disabled = false;
      presetSelect.disabled = false;
    }
  });
}

// ============================================================================
// 02. 計時器
// ============================================================================
function initTimer(): void {
  const hrsInput = byId<HTMLInputElement>('timer-hours');
  const minsInput = byId<HTMLInputElement>('timer-minutes');
  const secsInput = byId<HTMLInputElement>('timer-seconds');
  const displayEl = byId<HTMLDivElement>('timer-display');
  const stateLabel = byId<HTMLSpanElement>('timer-state-label');
  const progressEl = byId<HTMLDivElement>('timer-progress');
  const toggleBtn = byId<HTMLButtonElement>('timer-toggle');
  const resetBtn = byId<HTMLButtonElement>('timer-reset');
  const soundBtn = byId<HTMLButtonElement>('timer-test-sound');
  const statusEl = byId<HTMLDivElement>('timer-status');

  let totalSeconds = 300;
  let remainingSeconds = 300;
  let targetTimestamp = 0;
  let intervalId: number | null = null;
  let running = false;

  const readInputDuration = (): number => {
    const h = Math.max(0, Math.min(99, Number(hrsInput.value) || 0));
    const m = Math.max(0, Math.min(59, Number(minsInput.value) || 0));
    const s = Math.max(0, Math.min(59, Number(secsInput.value) || 0));
    return h * 3600 + m * 60 + s;
  };

  const syncInputsFromSeconds = (secs: number) => {
    const clamped = Math.max(0, Math.floor(secs));
    hrsInput.value = String(Math.floor(clamped / 3600));
    minsInput.value = String(Math.floor((clamped % 3600) / 60));
    secsInput.value = String(clamped % 60);
  };

  const render = () => {
    const formatted = formatTimerClock(remainingSeconds);
    displayEl.textContent = formatted;
    const pct = totalSeconds > 0 ? ((totalSeconds - remainingSeconds) / totalSeconds) * 100 : 0;
    progressEl.style.width = `${Math.max(0, Math.min(100, pct))}%`;
    if (running) {
      document.title = `⏱ ${formatted} · PJMI 小工具箱`;
    } else if (activeTool === 'timer') {
      document.title = DEFAULT_PAGE_TITLE;
    }
  };

  const stopLoop = () => {
    if (intervalId !== null) {
      window.clearInterval(intervalId);
      intervalId = null;
    }
    running = false;
  };

  const applyNewDuration = (secs: number) => {
    stopLoop();
    totalSeconds = secs;
    remainingSeconds = secs;
    syncInputsFromSeconds(secs);
    toggleBtn.textContent = '開始倒數';
    stateLabel.textContent = '待命中';
    statusEl.className = 'status-bar';
    statusEl.textContent = '設定時間後按「開始倒數」。';
    document.title = DEFAULT_PAGE_TITLE;
    render();
  };

  [hrsInput, minsInput, secsInput].forEach((input) => {
    input.addEventListener('change', () => {
      if (!running) applyNewDuration(readInputDuration());
    });
  });

  document.querySelectorAll<HTMLButtonElement>('[data-timer-preset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const secs = Number(btn.dataset.timerPreset || '300');
      applyNewDuration(secs);
    });
  });

  toggleBtn.addEventListener('click', () => {
    if (running) {
      remainingSeconds = Math.max(0, (targetTimestamp - Date.now()) / 1000);
      stopLoop();
      toggleBtn.textContent = '繼續倒數';
      stateLabel.textContent = '已暫停';
      statusEl.className = 'status-bar';
      statusEl.textContent = '計時已暫停。';
      render();
      return;
    }

    if (remainingSeconds <= 0) {
      totalSeconds = readInputDuration();
      remainingSeconds = totalSeconds;
    } else if (totalSeconds === 0) {
      totalSeconds = readInputDuration();
      remainingSeconds = totalSeconds;
    }

    if (remainingSeconds <= 0) {
      statusEl.className = 'status-bar is-warning';
      statusEl.textContent = '請先設定大於 0 秒的時間。';
      return;
    }

    running = true;
    targetTimestamp = Date.now() + remainingSeconds * 1000;
    toggleBtn.textContent = '暫停';
    stateLabel.textContent = '倒數中';
    statusEl.className = 'status-bar';
    statusEl.textContent = '計時進行中…';

    intervalId = window.setInterval(() => {
      const left = (targetTimestamp - Date.now()) / 1000;
      if (left <= 0) {
        remainingSeconds = 0;
        stopLoop();
        toggleBtn.textContent = '開始倒數';
        stateLabel.textContent = '時間到';
        statusEl.className = 'status-bar is-success';
        statusEl.textContent = '計時結束！';
        document.title = '🔔 時間到！· PJMI 小工具箱';
        playChime('timer');
        render();
      } else {
        remainingSeconds = left;
        render();
      }
    }, 100);
    render();
  });

  resetBtn.addEventListener('click', () => {
    applyNewDuration(readInputDuration());
  });

  soundBtn.addEventListener('click', () => {
    playChime('timer');
  });

  render();
}

// ============================================================================
// 03. 碼錶
// ============================================================================
function initStopwatch(): void {
  const displayEl = byId<HTMLDivElement>('sw-display');
  const lapCountEl = byId<HTMLSpanElement>('sw-lap-count');
  const toggleBtn = byId<HTMLButtonElement>('sw-toggle');
  const lapBtn = byId<HTMLButtonElement>('sw-lap');
  const resetBtn = byId<HTMLButtonElement>('sw-reset');
  const copyBtn = byId<HTMLButtonElement>('sw-copy');
  const lapsBody = byId<HTMLTableSectionElement>('sw-laps-body');

  type LapEntry = { index: number; splitMs: number; totalMs: number };
  let running = false;
  let accumulatedMs = 0;
  let startPerf = 0;
  let lastLapTotalMs = 0;
  let rafId = 0;
  let laps: LapEntry[] = [];

  const elapsedNow = (): number => (running ? accumulatedMs + (performance.now() - startPerf) : accumulatedMs);

  const renderLaps = () => {
    lapCountEl.textContent = `${laps.length} 圈紀錄`;
    copyBtn.disabled = laps.length === 0;
    if (laps.length === 0) {
      lapsBody.innerHTML = '<tr><td colspan="4">尚無分圈紀錄，啟動碼錶後點選「記錄分圈」。</td></tr>';
      return;
    }

    let minSplit = Infinity;
    let maxSplit = -Infinity;
    if (laps.length >= 2) {
      for (const lap of laps) {
        if (lap.splitMs < minSplit) minSplit = lap.splitMs;
        if (lap.splitMs > maxSplit) maxSplit = lap.splitMs;
      }
    }

    lapsBody.innerHTML = [...laps]
      .reverse()
      .map((lap) => {
        let badge = '';
        if (laps.length >= 2 && lap.splitMs === minSplit) {
          badge = '<span class="badge badge--best">最快</span>';
        } else if (laps.length >= 2 && lap.splitMs === maxSplit) {
          badge = '<span class="badge badge--worst">最慢</span>';
        }
        return `
          <tr>
            <td>#${String(lap.index).padStart(2, '0')}</td>
            <td>${formatStopwatchClock(lap.splitMs)}</td>
            <td>${formatStopwatchClock(lap.totalMs)}</td>
            <td>${badge}</td>
          </tr>
        `;
      })
      .join('');
  };

  const tick = () => {
    displayEl.textContent = formatStopwatchClock(elapsedNow());
    if (running) {
      rafId = window.requestAnimationFrame(tick);
    }
  };

  toggleBtn.addEventListener('click', () => {
    if (running) {
      accumulatedMs = elapsedNow();
      running = false;
      window.cancelAnimationFrame(rafId);
      toggleBtn.textContent = '繼續計時';
      lapBtn.disabled = true;
      resetBtn.disabled = false;
      displayEl.textContent = formatStopwatchClock(accumulatedMs);
    } else {
      startPerf = performance.now();
      running = true;
      toggleBtn.textContent = '暫停';
      lapBtn.disabled = false;
      resetBtn.disabled = false;
      rafId = window.requestAnimationFrame(tick);
    }
  });

  lapBtn.addEventListener('click', () => {
    if (!running) return;
    const totalMs = elapsedNow();
    const splitMs = totalMs - lastLapTotalMs;
    lastLapTotalMs = totalMs;
    laps.push({ index: laps.length + 1, splitMs, totalMs });
    renderLaps();
  });

  resetBtn.addEventListener('click', () => {
    running = false;
    window.cancelAnimationFrame(rafId);
    accumulatedMs = 0;
    lastLapTotalMs = 0;
    laps = [];
    displayEl.textContent = '00:00.00';
    toggleBtn.textContent = '開始計時';
    lapBtn.disabled = true;
    resetBtn.disabled = true;
    renderLaps();
  });

  copyBtn.addEventListener('click', async () => {
    if (laps.length === 0) return;
    const text = laps
      .map((l) => `Lap ${l.index}\t單圈 ${formatStopwatchClock(l.splitMs)}\t累計 ${formatStopwatchClock(l.totalMs)}`)
      .join('\n');
    await navigator.clipboard.writeText(text);
    const original = copyBtn.textContent;
    copyBtn.textContent = '已複製 ✓';
    window.setTimeout(() => {
      copyBtn.textContent = original;
    }, 2000);
  });
}

// ============================================================================
// 04. 蕃茄鐘
// ============================================================================
function initPomodoro(): void {
  type PomoMode = 'focus' | 'short' | 'long';
  const STORAGE_KEY = 'pjmi_tools_pomodoro_count';

  const phaseLabel = byId<HTMLSpanElement>('pomo-phase-label');
  const completedLabel = byId<HTMLSpanElement>('pomo-completed-label');
  const displayEl = byId<HTMLDivElement>('pomo-display');
  const progressEl = byId<HTMLDivElement>('pomo-progress');
  const focusInput = byId<HTMLInputElement>('pomo-focus-min');
  const shortInput = byId<HTMLInputElement>('pomo-short-min');
  const longInput = byId<HTMLInputElement>('pomo-long-min');
  const toggleBtn = byId<HTMLButtonElement>('pomo-toggle');
  const skipBtn = byId<HTMLButtonElement>('pomo-skip');
  const resetBtn = byId<HTMLButtonElement>('pomo-reset');
  const clearCountBtn = byId<HTMLButtonElement>('pomo-clear-count');
  const modeButtons = document.querySelectorAll<HTMLButtonElement>('[data-pomo-mode]');

  let mode: PomoMode = 'focus';
  let completedCount = Number(window.localStorage.getItem(STORAGE_KEY) || '0') || 0;
  let running = false;
  let targetTs = 0;
  let intervalId: number | null = null;

  const getModeDurationSeconds = (m: PomoMode): number => {
    const val =
      m === 'focus'
        ? Number(focusInput.value) || 25
        : m === 'short'
          ? Number(shortInput.value) || 5
          : Number(longInput.value) || 15;
    return Math.max(1, Math.min(120, val)) * 60;
  };

  let totalSecs = getModeDurationSeconds(mode);
  let remainingSecs = totalSecs;

  const MODE_TITLES: Record<PomoMode, string> = {
    focus: '專注階段 · FOCUS',
    short: '短休息 · SHORT BREAK',
    long: '長休息 · LONG BREAK',
  };

  const render = () => {
    phaseLabel.textContent = MODE_TITLES[mode];
    completedLabel.textContent = `已完成 ${completedCount} 個蕃茄鐘`;
    const clock = formatTimerClock(remainingSecs);
    displayEl.textContent = clock;
    const pct = totalSecs > 0 ? ((totalSecs - remainingSecs) / totalSecs) * 100 : 0;
    progressEl.style.width = `${Math.max(0, Math.min(100, pct))}%`;
    modeButtons.forEach((btn) => {
      btn.setAttribute('aria-pressed', btn.dataset.pomoMode === mode ? 'true' : 'false');
    });
    toggleBtn.textContent = running ? '暫停' : mode === 'focus' ? '開始專注' : '開始休息';
    if (running) {
      document.title = `🍅 ${clock} · PJMI 小工具箱`;
    } else if (activeTool === 'pomodoro') {
      document.title = DEFAULT_PAGE_TITLE;
    }
  };

  const stop = () => {
    if (intervalId !== null) {
      window.clearInterval(intervalId);
      intervalId = null;
    }
    running = false;
  };

  const setMode = (nextMode: PomoMode) => {
    stop();
    mode = nextMode;
    totalSecs = getModeDurationSeconds(mode);
    remainingSecs = totalSecs;
    render();
  };

  const advanceNextPhase = (fromCompletion: boolean) => {
    if (fromCompletion && mode === 'focus') {
      completedCount += 1;
      window.localStorage.setItem(STORAGE_KEY, String(completedCount));
      setMode(completedCount % 4 === 0 ? 'long' : 'short');
    } else if (mode === 'focus') {
      setMode((completedCount + 1) % 4 === 0 ? 'long' : 'short');
    } else {
      setMode('focus');
    }
  };

  modeButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      const m = btn.dataset.pomoMode as PomoMode;
      setMode(m);
    });
  });

  [focusInput, shortInput, longInput].forEach((input) => {
    input.addEventListener('change', () => {
      if (!running) {
        totalSecs = getModeDurationSeconds(mode);
        remainingSecs = totalSecs;
        render();
      }
    });
  });

  toggleBtn.addEventListener('click', () => {
    if (running) {
      remainingSecs = Math.max(0, (targetTs - Date.now()) / 1000);
      stop();
      render();
      return;
    }
    if (remainingSecs <= 0) {
      totalSecs = getModeDurationSeconds(mode);
      remainingSecs = totalSecs;
    }
    running = true;
    targetTs = Date.now() + remainingSecs * 1000;
    intervalId = window.setInterval(() => {
      const left = (targetTs - Date.now()) / 1000;
      if (left <= 0) {
        stop();
        playChime('pomodoro');
        advanceNextPhase(true);
      } else {
        remainingSecs = left;
        render();
      }
    }, 200);
    render();
  });

  skipBtn.addEventListener('click', () => advanceNextPhase(false));
  resetBtn.addEventListener('click', () => setMode(mode));
  clearCountBtn.addEventListener('click', () => {
    completedCount = 0;
    window.localStorage.setItem(STORAGE_KEY, '0');
    render();
  });

  render();
}

// ============================================================================
// 05. 文字計數
// ============================================================================
function initTextCounter(): void {
  const input = byId<HTMLTextAreaElement>('tc-input');
  const totalEl = byId<HTMLSpanElement>('tc-total');
  const noSpaceEl = byId<HTMLSpanElement>('tc-no-space');
  const hanEl = byId<HTMLSpanElement>('tc-han');
  const enEl = byId<HTMLSpanElement>('tc-en');
  const digitsEl = byId<HTMLSpanElement>('tc-digits');
  const linesEl = byId<HTMLSpanElement>('tc-lines');
  const bytesEl = byId<HTMLSpanElement>('tc-bytes');
  const readEl = byId<HTMLSpanElement>('tc-read');

  const cleanSpacesBtn = byId<HTMLButtonElement>('tc-clean-spaces');
  const stripEmptyBtn = byId<HTMLButtonElement>('tc-strip-empty');
  const toHalfBtn = byId<HTMLButtonElement>('tc-to-half');
  const copyBtn = byId<HTMLButtonElement>('tc-copy');
  const clearBtn = byId<HTMLButtonElement>('tc-clear');

  const update = () => {
    const m = analyzeText(input.value);
    totalEl.textContent = m.totalChars.toLocaleString('zh-TW');
    noSpaceEl.textContent = m.charsNoSpaces.toLocaleString('zh-TW');
    hanEl.textContent = m.hanChars.toLocaleString('zh-TW');
    enEl.textContent = m.englishWords.toLocaleString('zh-TW');
    digitsEl.textContent = m.digits.toLocaleString('zh-TW');
    linesEl.textContent = `${m.lines} / ${m.paragraphs}`;
    bytesEl.textContent = m.utf8Bytes.toLocaleString('zh-TW');
    if (m.readingSeconds === 0) readEl.textContent = '0 秒';
    else if (m.readingSeconds < 60) readEl.textContent = `${m.readingSeconds} 秒`;
    else readEl.textContent = `${Math.floor(m.readingSeconds / 60)} 分 ${m.readingSeconds % 60} 秒`;
  };

  input.addEventListener('input', update);
  cleanSpacesBtn.addEventListener('click', () => {
    input.value = normalizeSpaces(input.value);
    update();
  });
  stripEmptyBtn.addEventListener('click', () => {
    input.value = stripBlankLines(input.value);
    update();
  });
  toHalfBtn.addEventListener('click', () => {
    input.value = fullWidthToHalfWidth(input.value);
    update();
  });
  copyBtn.addEventListener('click', async () => {
    await navigator.clipboard.writeText(input.value);
    copyBtn.textContent = '已複製 ✓';
    window.setTimeout(() => {
      copyBtn.textContent = '複製文字';
    }, 2000);
  });
  clearBtn.addEventListener('click', () => {
    input.value = '';
    update();
    input.focus();
  });

  update();
}

// ============================================================================
// 06. 存證信函產生器
// ============================================================================
function initLegalLetter(): void {
  const tplSelect = byId<HTMLSelectElement>('ll-template');
  const dateInput = byId<HTMLInputElement>('ll-date');
  const senderNameInput = byId<HTMLInputElement>('ll-sender-name');
  const senderAddrInput = byId<HTMLInputElement>('ll-sender-addr');
  const recipientNameInput = byId<HTMLInputElement>('ll-recipient-name');
  const recipientAddrInput = byId<HTMLInputElement>('ll-recipient-addr');
  const ccNameInput = byId<HTMLInputElement>('ll-cc-name');
  const postOfficeInput = byId<HTMLInputElement>('ll-post-office');
  const subjectInput = byId<HTMLInputElement>('ll-subject');
  const bodyInput = byId<HTMLTextAreaElement>('ll-body');
  const indentCheckbox = byId<HTMLInputElement>('ll-indent');
  const statsNote = byId<HTMLParagraphElement>('ll-stats-note');
  const preview = byId<HTMLDivElement>('ll-preview');
  const printBtn = byId<HTMLButtonElement>('ll-print');

  dateInput.value = todayIso();

  const applyTemplate = (id: string) => {
    const tpl = LEGAL_LETTER_TEMPLATES.find((t) => t.id === id) ?? LEGAL_LETTER_TEMPLATES[0];
    subjectInput.value = tpl.subject;
    bodyInput.value = tpl.body;
  };

  applyTemplate(tplSelect.value);

  const render = () => {
    const pages = paginateLegalLetterText(bodyInput.value, indentCheckbox.checked);
    const charCount = Array.from(bodyInput.value.replace(/\r?\n/g, '')).length;
    statsNote.textContent = `共 ${pages.length} 頁（每頁 20 格 × 10 列）· 內文 ${charCount} 字`;

    const rocDate = formatRocDate(dateInput.value);
    const colHeaders = Array.from({ length: LEGAL_GRID_COLS }, (_, i) => `<th>${i + 1}</th>`).join('');
    const ccDisplay = ccNameInput.value.trim() || '（無）';
    const postDisplay = postOfficeInput.value.trim() || '＿＿＿＿＿＿郵局';
    const subjectDisplay = subjectInput.value.trim();

    preview.innerHTML = pages
      .map((page) => {
        const rowsHtml = page.rows
          .map((row, rIdx) => {
            const cells = row.map((ch) => `<td>${escapeHtml(ch)}</td>`).join('');
            return `<tr><th class="legal-grid__row-idx" scope="row">${rIdx + 1}</th>${cells}</tr>`;
          })
          .join('');

        return `
          <article class="legal-sheet">
            <div class="legal-sheet__header">
              <h3 class="legal-sheet__title">郵 局 存 證 信 函 用 紙</h3>
              <span>${escapeHtml(postDisplay)} · 第 ${page.pageNumber} 頁／共 ${pages.length} 頁</span>
            </div>
            <div class="legal-sheet__meta">
              <div><strong>寄件人：</strong>${escapeHtml(senderNameInput.value)}<br /><strong>地址：</strong>${escapeHtml(senderAddrInput.value)}</div>
              <div><strong>收件人：</strong>${escapeHtml(recipientNameInput.value)}<br /><strong>地址：</strong>${escapeHtml(recipientAddrInput.value)}</div>
              <div><strong>副本收件人：</strong>${escapeHtml(ccDisplay)}</div>
              <div><strong>交寄日期：</strong>${escapeHtml(rocDate)}</div>
            </div>
            ${subjectDisplay ? `<div class="legal-sheet__subject"><strong>主旨：</strong>${escapeHtml(subjectDisplay)}</div>` : ''}
            <div class="legal-grid-scroll">
              <table class="legal-grid" aria-label="存證信函第 ${page.pageNumber} 頁 20×10 格線">
                <thead><tr><th class="legal-grid__row-idx">列＼格</th>${colHeaders}</tr></thead>
                <tbody>${rowsHtml}</tbody>
              </table>
            </div>
            <div class="legal-sheet__footer">
              <span>附註：一、存證信函正副本一式三份（含郵局存證聯）。二、本頁每列 20 格、每頁 10 列。</span>
              <span>騎縫／郵局驗印欄：＿＿＿＿＿＿＿＿</span>
            </div>
          </article>
        `;
      })
      .join('');
  };

  tplSelect.addEventListener('change', () => {
    applyTemplate(tplSelect.value);
    render();
  });

  [
    dateInput,
    senderNameInput,
    senderAddrInput,
    recipientNameInput,
    recipientAddrInput,
    ccNameInput,
    postOfficeInput,
    subjectInput,
    bodyInput,
    indentCheckbox,
  ].forEach((el) => el.addEventListener('input', render));

  printBtn.addEventListener('click', () => {
    document.body.dataset.printTarget = 'legal-letter';
    window.print();
  });

  render();
}

// ============================================================================
// 07. 收據產生器
// ============================================================================
function initReceipt(): void {
  type ReceiptItem = { name: string; qty: number; price: number; note: string };

  const titleInput = byId<HTMLInputElement>('rc-title');
  const noInput = byId<HTMLInputElement>('rc-no');
  const dateInput = byId<HTMLInputElement>('rc-date');
  const layoutSelect = byId<HTMLSelectElement>('rc-layout');
  const buyerInput = byId<HTMLInputElement>('rc-buyer');
  const buyerTaxInput = byId<HTMLInputElement>('rc-buyer-tax');
  const sellerInput = byId<HTMLInputElement>('rc-seller');
  const sellerTaxInput = byId<HTMLInputElement>('rc-seller-tax');
  const sellerContactInput = byId<HTMLInputElement>('rc-seller-contact');
  const handlerInput = byId<HTMLInputElement>('rc-handler');
  const itemsBody = byId<HTMLTableSectionElement>('rc-items-body');
  const addItemBtn = byId<HTMLButtonElement>('rc-add-item');
  const preview = byId<HTMLDivElement>('rc-preview');
  const printBtn = byId<HTMLButtonElement>('rc-print');

  dateInput.value = todayIso();

  let items: ReceiptItem[] = [
    { name: '社團活動材料費（感測器模組）', qty: 2, price: 450, note: '含線材' },
    { name: '3D 列印耗材分攤', qty: 1, price: 300, note: '' },
  ];

  const renderPreview = () => {
    const total = items.reduce((sum, item) => sum + Math.max(0, Math.round(item.qty * item.price)), 0);
    const chineseTotal = toTraditionalChineseCurrency(total);
    const rocDate = formatRocDate(dateInput.value);
    const isDuplex = layoutSelect.value === 'duplex';

    const buildSheet = (copyLabel: string, extraClass = '') => `
      <article class="receipt-sheet ${extraClass}">
        <div class="receipt-sheet__head">
          <div>
            <h3 class="receipt-sheet__title">${escapeHtml(titleInput.value || '收據')}</h3>
            <div>單號：${escapeHtml(noInput.value || '—')} · 開立日期：${escapeHtml(rocDate)}</div>
          </div>
          <span class="receipt-sheet__copy-tag">${escapeHtml(copyLabel)}</span>
        </div>

        <div class="receipt-sheet__parties">
          <div><strong>買受人／繳款人：</strong>${escapeHtml(buyerInput.value || '—')}</div>
          <div><strong>統一編號：</strong>${escapeHtml(buyerTaxInput.value || '—')}</div>
        </div>

        <table class="receipt-sheet__table">
          <thead>
            <tr>
              <th scope="col">品名 / 項目</th>
              <th scope="col" class="receipt-sheet__num">數量</th>
              <th scope="col" class="receipt-sheet__num">單價</th>
              <th scope="col" class="receipt-sheet__num">金額</th>
              <th scope="col">備註</th>
            </tr>
          </thead>
          <tbody>
            ${items
              .map((item) => {
                const sub = Math.max(0, Math.round(item.qty * item.price));
                return `
                  <tr>
                    <td>${escapeHtml(item.name || '—')}</td>
                    <td class="receipt-sheet__num">${item.qty}</td>
                    <td class="receipt-sheet__num">NT$ ${item.price.toLocaleString('zh-TW')}</td>
                    <td class="receipt-sheet__num">NT$ ${sub.toLocaleString('zh-TW')}</td>
                    <td>${escapeHtml(item.note)}</td>
                  </tr>
                `;
              })
              .join('')}
          </tbody>
        </table>

        <div class="receipt-sheet__totals">
          <div><strong>新台幣大寫：</strong><span>${escapeHtml(chineseTotal)}</span></div>
          <div><strong>合計金額：NT$ ${total.toLocaleString('zh-TW')}</strong></div>
        </div>

        <div class="receipt-sheet__signatures">
          <div>
            <div><strong>收款單位：</strong>${escapeHtml(sellerInput.value || '—')}</div>
            <div>${escapeHtml(sellerTaxInput.value)}</div>
            <div>${escapeHtml(sellerContactInput.value)}</div>
            <div>${escapeHtml(handlerInput.value)}</div>
          </div>
          <div class="receipt-stamp">
            <span>收款單位<br />專用章</span>
          </div>
        </div>
      </article>
    `;

    preview.innerHTML = isDuplex
      ? `${buildSheet('第一聯：存根聯', 'receipt-sheet--duplex')}<div class="receipt-divider">✂ 沿此線裁切</div>${buildSheet('第二聯：收執聯', 'receipt-sheet--duplex')}`
      : buildSheet('收執聯');
  };

  const renderItemsEditor = () => {
    itemsBody.innerHTML = items
      .map(
        (item, idx) => `
          <tr>
            <td><input class="input" type="text" data-rc-idx="${idx}" data-rc-field="name" value="${escapeHtml(item.name)}" aria-label="第 ${idx + 1} 項品名" /></td>
            <td><input class="input" type="number" min="0" step="1" data-rc-idx="${idx}" data-rc-field="qty" value="${item.qty}" aria-label="第 ${idx + 1} 項數量" /></td>
            <td><input class="input" type="number" min="0" step="1" data-rc-idx="${idx}" data-rc-field="price" value="${item.price}" aria-label="第 ${idx + 1} 項單價" /></td>
            <td><input class="input" type="text" data-rc-idx="${idx}" data-rc-field="note" value="${escapeHtml(item.note)}" aria-label="第 ${idx + 1} 項備註" /></td>
            <td><button class="btn btn--sm btn--danger" type="button" data-rc-remove="${idx}" ${items.length <= 1 ? 'disabled' : ''}>刪除</button></td>
          </tr>
        `,
      )
      .join('');

    itemsBody.querySelectorAll<HTMLInputElement>('[data-rc-field]').forEach((input) => {
      input.addEventListener('input', () => {
        const idx = Number(input.dataset.rcIdx);
        const field = input.dataset.rcField as keyof ReceiptItem;
        if (field === 'qty' || field === 'price') {
          items[idx][field] = Math.max(0, Number(input.value) || 0);
        } else {
          items[idx][field] = input.value;
        }
        renderPreview();
      });
    });

    itemsBody.querySelectorAll<HTMLButtonElement>('[data-rc-remove]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (items.length <= 1) return;
        const idx = Number(btn.dataset.rcRemove);
        items = items.filter((_, i) => i !== idx);
        renderItemsEditor();
        renderPreview();
      });
    });
  };

  addItemBtn.addEventListener('click', () => {
    items.push({ name: '新增項目', qty: 1, price: 0, note: '' });
    renderItemsEditor();
    renderPreview();
  });

  [
    titleInput,
    noInput,
    dateInput,
    layoutSelect,
    buyerInput,
    buyerTaxInput,
    sellerInput,
    sellerTaxInput,
    sellerContactInput,
    handlerInput,
  ].forEach((el) => el.addEventListener('input', renderPreview));

  printBtn.addEventListener('click', () => {
    document.body.dataset.printTarget = 'receipt';
    window.print();
  });

  renderItemsEditor();
  renderPreview();
}

// ============================================================================
// 08. QR Code 產生器
// ============================================================================
function initQrGenerator(): void {
  const modeButtons = document.querySelectorAll<HTMLButtonElement>('[data-qr-mode]');
  const panes: Record<QrMode, HTMLElement> = {
    text: byId('qr-fields-text'),
    wifi: byId('qr-fields-wifi'),
    email: byId('qr-fields-email'),
    phone: byId('qr-fields-phone'),
  };

  const textInput = byId<HTMLTextAreaElement>('qr-text');
  const wifiSsid = byId<HTMLInputElement>('qr-wifi-ssid');
  const wifiPass = byId<HTMLInputElement>('qr-wifi-pass');
  const wifiEnc = byId<HTMLSelectElement>('qr-wifi-enc');
  const wifiHidden = byId<HTMLInputElement>('qr-wifi-hidden');
  const emailAddr = byId<HTMLInputElement>('qr-email-addr');
  const emailSubj = byId<HTMLInputElement>('qr-email-subj');
  const emailBody = byId<HTMLTextAreaElement>('qr-email-body');
  const phoneNum = byId<HTMLInputElement>('qr-phone-num');

  const ecSelect = byId<HTMLSelectElement>('qr-ec');
  const sizeSelect = byId<HTMLSelectElement>('qr-size');
  const marginSelect = byId<HTMLSelectElement>('qr-margin');
  const fgInput = byId<HTMLInputElement>('qr-fg');
  const bgInput = byId<HTMLInputElement>('qr-bg');

  const canvas = byId<HTMLCanvasElement>('qr-canvas');
  const payloadPreview = byId<HTMLParagraphElement>('qr-payload-preview');
  const dlPngBtn = byId<HTMLButtonElement>('qr-dl-png');
  const dlSvgBtn = byId<HTMLButtonElement>('qr-dl-svg');
  const copyBtn = byId<HTMLButtonElement>('qr-copy');

  let mode: QrMode = 'text';

  const getPayload = (): string => {
    if (mode === 'text') return buildQrPayload({ mode: 'text', text: textInput.value });
    if (mode === 'wifi') {
      return buildQrPayload({
        mode: 'wifi',
        ssid: wifiSsid.value,
        password: wifiPass.value,
        encryption: wifiEnc.value as 'WPA' | 'WEP' | 'nopass',
        hidden: wifiHidden.checked,
      });
    }
    if (mode === 'email') {
      return buildQrPayload({
        mode: 'email',
        address: emailAddr.value,
        subject: emailSubj.value,
        body: emailBody.value,
      });
    }
    return buildQrPayload({ mode: 'phone', number: phoneNum.value });
  };

  const renderQr = async () => {
    const payload = getPayload();
    if (!payload) {
      const ctx = canvas.getContext('2d');
      ctx?.clearRect(0, 0, canvas.width, canvas.height);
      payloadPreview.textContent = '請輸入內容以產生 QR Code。';
      dlPngBtn.disabled = true;
      dlSvgBtn.disabled = true;
      copyBtn.disabled = true;
      return;
    }

    dlPngBtn.disabled = false;
    dlSvgBtn.disabled = false;
    copyBtn.disabled = false;
    payloadPreview.textContent = payload;

    const ec = ecSelect.value as 'L' | 'M' | 'Q' | 'H';
    const margin = Number(marginSelect.value) || 2;
    await QRCode.toCanvas(canvas, payload, {
      width: 280,
      margin,
      errorCorrectionLevel: ec,
      color: { dark: fgInput.value, light: bgInput.value },
    });
  };

  modeButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      mode = btn.dataset.qrMode as QrMode;
      modeButtons.forEach((b) => b.setAttribute('aria-pressed', b === btn ? 'true' : 'false'));
      (Object.keys(panes) as QrMode[]).forEach((k) => {
        panes[k].classList.toggle('is-hidden', k !== mode);
      });
      void renderQr();
    });
  });

  [
    textInput,
    wifiSsid,
    wifiPass,
    wifiEnc,
    wifiHidden,
    emailAddr,
    emailSubj,
    emailBody,
    phoneNum,
    ecSelect,
    sizeSelect,
    marginSelect,
    fgInput,
    bgInput,
  ].forEach((el) => el.addEventListener('input', () => void renderQr()));

  dlPngBtn.addEventListener('click', async () => {
    const payload = getPayload();
    if (!payload) return;
    const width = Number(sizeSelect.value) || 512;
    const dataUrl = await QRCode.toDataURL(payload, {
      width,
      margin: Number(marginSelect.value) || 2,
      errorCorrectionLevel: ecSelect.value as 'L' | 'M' | 'Q' | 'H',
      color: { dark: fgInput.value, light: bgInput.value },
    });
    const link = document.createElement('a');
    link.href = dataUrl;
    link.download = `pjmi-qrcode-${width}px.png`;
    link.click();
  });

  dlSvgBtn.addEventListener('click', async () => {
    const payload = getPayload();
    if (!payload) return;
    const svg = await QRCode.toString(payload, {
      type: 'svg',
      margin: Number(marginSelect.value) || 2,
      errorCorrectionLevel: ecSelect.value as 'L' | 'M' | 'Q' | 'H',
      color: { dark: fgInput.value, light: bgInput.value },
    });
    const blob = new Blob([svg], { type: 'image/svg+xml' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'pjmi-qrcode.svg';
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  });

  copyBtn.addEventListener('click', async () => {
    const payload = getPayload();
    if (!payload) return;
    const width = Number(sizeSelect.value) || 512;
    const offscreen = document.createElement('canvas');
    await QRCode.toCanvas(offscreen, payload, {
      width,
      margin: Number(marginSelect.value) || 2,
      errorCorrectionLevel: ecSelect.value as 'L' | 'M' | 'Q' | 'H',
      color: { dark: fgInput.value, light: bgInput.value },
    });
    const blob = await new Promise<Blob | null>((resolve) => offscreen.toBlob(resolve, 'image/png'));
    if (!blob) return;
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      copyBtn.textContent = '已複製 ✓';
    } catch {
      await navigator.clipboard.writeText(payload);
      copyBtn.textContent = '已複製文字 ✓';
    }
    window.setTimeout(() => {
      copyBtn.textContent = '複製圖片';
    }, 2000);
  });

  void renderQr();
}

// ============================================================================
// Bootstrap
// ============================================================================
window.addEventListener('afterprint', () => {
  delete document.body.dataset.printTarget;
});

initNavigationAndCmdK();
initPdfCompressor();
initTimer();
initStopwatch();
initPomodoro();
initTextCounter();
initLegalLetter();
initReceipt();
initQrGenerator();
