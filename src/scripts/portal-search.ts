/** 站台篩選：依標題、說明、網址與關鍵字即時過濾，純 DOM 操作，不送出任何資料。 */
export function matchesQuery(haystack: string, query: string): boolean {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  const text = haystack.toLowerCase();
  return terms.every((t) => text.includes(t));
}

export function initPortalSearch(doc: Document = document): void {
  const input = doc.querySelector<HTMLInputElement>('[data-search-input]');
  if (!input) return;
  const rows = [...doc.querySelectorAll<HTMLElement>('[data-service]')];
  const groups = [...doc.querySelectorAll<HTMLElement>('[data-group]')];
  const status = doc.querySelector<HTMLElement>('[data-search-status]');
  const empty = doc.querySelector<HTMLElement>('[data-search-empty]');
  const clear = doc.querySelector<HTMLButtonElement>('[data-search-clear]');
  const total = rows.length;

  const apply = () => {
    const query = input.value.trim();
    let shown = 0;
    for (const row of rows) {
      const hit = !query || matchesQuery(row.dataset.search ?? '', query);
      row.hidden = !hit;
      if (hit) shown++;
    }
    for (const group of groups) {
      group.hidden = !group.querySelector('[data-service]:not([hidden])');
    }
    if (clear) clear.hidden = !query;
    if (empty) empty.hidden = shown !== 0;
    if (status) status.textContent = query ? `符合 ${shown} / ${total} 個站台` : `共 ${total} 個站台`;
  };

  doc.querySelector('[data-search-form]')?.addEventListener('submit', (event) => event.preventDefault());
  input.addEventListener('input', apply);
  clear?.addEventListener('click', () => {
    input.value = '';
    apply();
    input.focus();
  });
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && input.value) {
      input.value = '';
      apply();
    } else if (event.key === 'Enter') {
      const first = rows.find((row) => !row.hidden)?.querySelector<HTMLAnchorElement>('a');
      if (first && input.value.trim()) first.click();
    }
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
