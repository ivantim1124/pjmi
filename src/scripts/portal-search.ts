import { iconPaths, searchIndex, type SearchEntry } from '../data/services';

/** 站台篩選與直接跳轉：輸入站台、工具名稱或細項內容，Enter 直接開啟對應位置。純本機比對，不送出任何資料。 */
export function matchesQuery(haystack: string, query: string): boolean {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  const text = haystack.toLowerCase();
  return terms.every((t) => text.includes(t));
}

/** 回傳依相關度排序的結果：名稱開頭 > 名稱包含 > 其他欄位包含；同分保留原順序。 */
export function rankEntries(query: string, entries: SearchEntry[] = searchIndex, limit = 7): SearchEntry[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const terms = q.split(/\s+/);
  const scored: { entry: SearchEntry; score: number; order: number }[] = [];
  entries.forEach((entry, order) => {
    const label = entry.label.toLowerCase();
    const all = `${entry.label} ${entry.parent} ${entry.keywords} ${entry.host}`.toLowerCase();
    if (!terms.every((t) => all.includes(t))) return;
    const score = label.startsWith(q) ? 0 : label.includes(q) ? 1 : terms.every((t) => label.includes(t)) ? 2 : 3;
    scored.push({ entry, score, order });
  });
  scored.sort((a, b) => a.score - b.score || a.order - b.order);
  return scored.slice(0, limit).map((s) => s.entry);
}

const SVG_NS = 'http://www.w3.org/2000/svg';

function iconNode(path: string): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.75');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS(SVG_NS, 'path');
  p.setAttribute('d', path);
  svg.append(p);
  return svg;
}

export function initPortalSearch(doc: Document = document): void {
  const input = doc.querySelector<HTMLInputElement>('[data-search-input]');
  if (!input) return;
  const rows = [...doc.querySelectorAll<HTMLElement>('[data-service]')];
  const groups = [...doc.querySelectorAll<HTMLElement>('[data-group]')];
  const status = doc.querySelector<HTMLElement>('[data-search-status]');
  const empty = doc.querySelector<HTMLElement>('[data-search-empty]');
  const clear = doc.querySelector<HTMLButtonElement>('[data-search-clear]');
  const list = doc.querySelector<HTMLUListElement>('[data-search-results]');
  const total = rows.length;
  let results: SearchEntry[] = [];
  let active = 0;

  const setActive = (index: number) => {
    if (!list || results.length === 0) return;
    active = (index + results.length) % results.length;
    list.querySelectorAll<HTMLElement>('[role="option"]').forEach((el, i) => {
      el.setAttribute('aria-selected', String(i === active));
    });
    input.setAttribute('aria-activedescendant', `search-opt-${active}`);
    list.querySelector<HTMLElement>(`#search-opt-${active}`)?.scrollIntoView({ block: 'nearest' });
  };

  const renderResults = () => {
    if (!list) return;
    list.replaceChildren();
    if (results.length === 0) {
      list.hidden = true;
      input.setAttribute('aria-expanded', 'false');
      input.removeAttribute('aria-activedescendant');
      return;
    }
    results.forEach((entry, i) => {
      const li = doc.createElement('li');
      li.id = `search-opt-${i}`;
      li.setAttribute('role', 'option');
      li.setAttribute('aria-selected', String(i === 0));
      const a = doc.createElement('a');
      a.className = 'result';
      a.href = entry.href;
      a.tabIndex = -1;
      const icon = doc.createElement('span');
      icon.className = 'result-icon';
      icon.append(iconNode(iconPaths[entry.icon]));
      const text = doc.createElement('span');
      text.className = 'result-text';
      const name = doc.createElement('span');
      name.className = 'result-name';
      name.textContent = entry.label;
      const where = doc.createElement('span');
      where.className = 'result-where';
      where.textContent = `${entry.parent}　${entry.host}`;
      text.append(name, where);
      const enter = doc.createElement('span');
      enter.className = 'result-go';
      enter.setAttribute('aria-hidden', 'true');
      enter.textContent = '↵';
      a.append(icon, text, enter);
      li.append(a);
      list.append(li);
    });
    list.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    active = 0;
    input.setAttribute('aria-activedescendant', 'search-opt-0');
  };

  const apply = () => {
    const query = input.value.trim();
    let shown = 0;
    for (const row of rows) {
      const hit = !query || matchesQuery(row.dataset.search ?? '', query);
      row.hidden = !hit;
      if (hit) shown++;
    }
    for (const group of groups) group.hidden = !group.querySelector('[data-service]:not([hidden])');
    if (clear) clear.hidden = !query;
    if (empty) empty.hidden = shown !== 0 || results.length > 0;
    results = rankEntries(query);
    renderResults();
    if (status) {
      status.textContent = !query ? `共 ${total} 個站台` : results.length ? `找到 ${results.length} 個結果，按 Enter 開啟第一個` : '沒有符合的結果';
    }
    if (empty) empty.hidden = shown !== 0 || results.length > 0;
  };

  const go = (entry: SearchEntry | undefined) => {
    if (entry) window.location.assign(entry.href);
  };

  doc.querySelector('[data-search-form]')?.addEventListener('submit', (event) => event.preventDefault());
  input.addEventListener('input', apply);
  clear?.addEventListener('click', () => {
    input.value = '';
    apply();
    input.focus();
  });
  input.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown' && results.length) {
      event.preventDefault();
      setActive(active + 1);
    } else if (event.key === 'ArrowUp' && results.length) {
      event.preventDefault();
      setActive(active - 1);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      go(results[active]);
    } else if (event.key === 'Escape') {
      if (list && !list.hidden) {
        list.hidden = true;
        input.setAttribute('aria-expanded', 'false');
      } else if (input.value) {
        input.value = '';
        apply();
      }
    }
  });
  input.addEventListener('focus', () => {
    if (results.length && list) {
      list.hidden = false;
      input.setAttribute('aria-expanded', 'true');
    }
  });
  doc.addEventListener('pointerdown', (event) => {
    if (list && !list.hidden && !(event.target as Element).closest('.search-field')) {
      list.hidden = true;
      input.setAttribute('aria-expanded', 'false');
    }
  });
  list?.addEventListener('pointermove', (event) => {
    const option = (event.target as Element).closest('[role="option"]');
    if (option) setActive([...list.children].indexOf(option));
  });
  doc.addEventListener('keydown', (event) => {
    const target = event.target as HTMLElement | null;
    const typing = target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);
    if (event.key === '/' && !typing && !event.metaKey && !event.ctrlKey && !event.altKey) {
      event.preventDefault();
      input.focus();
      input.select();
    }
  });
  apply();
}
