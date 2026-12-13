/** 頂部選單：捲動偵測（scroll-spy）、滑動指示器、手機選單。只用 CSSOM 與 class，符合 CSP。 */
export function initPortalNav(doc: Document = document): void {
  const nav = doc.querySelector<HTMLElement>('[data-nav]');
  if (!nav) return;
  const linksBox = nav.querySelector<HTMLElement>('[data-nav-links]');
  const indicator = nav.querySelector<HTMLElement>('[data-nav-indicator]');
  const toggle = nav.querySelector<HTMLButtonElement>('[data-nav-toggle]');
  const menu = nav.querySelector<HTMLElement>('[data-nav-menu]');
  const searchBtn = nav.querySelector<HTMLButtonElement>('[data-nav-search]');
  const links = [...nav.querySelectorAll<HTMLAnchorElement>('[data-nav-link]')];
  const sections = [...doc.querySelectorAll<HTMLElement>('[data-group-id]')];
  let active = '';

  // 1) 捲動後顯示底線
  const onScroll = () => nav.toggleAttribute('data-scrolled', window.scrollY > 8);
  window.addEventListener('scroll', onScroll, { passive: true });
  onScroll();

  // 2) 滑動指示器：位置以 CSS 變數交給 transform，動畫由 CSS 處理（可被中途打斷）
  const moveIndicator = () => {
    if (!indicator || !linksBox) return;
    const current = linksBox.querySelector<HTMLElement>(`[data-nav-link="${active}"]`);
    if (!current) {
      indicator.dataset.visible = 'false';
      return;
    }
    indicator.style.setProperty('--x', `${current.offsetLeft}px`);
    indicator.style.setProperty('--w', `${current.offsetWidth}px`);
    indicator.dataset.visible = 'true';
  };

  const setActive = (id: string) => {
    if (id === active) return;
    active = id;
    for (const link of links) {
      if (link.dataset.navLink === id) link.setAttribute('aria-current', 'true');
      else link.removeAttribute('aria-current');
    }
    moveIndicator();
  };

  if ('IntersectionObserver' in window) {
    const visible = new Map<string, number>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const id = (entry.target as HTMLElement).dataset.groupId ?? '';
          if (entry.isIntersecting) visible.set(id, entry.boundingClientRect.top);
          else visible.delete(id);
        }
        // 取最靠近觀察線的區塊；全部離開（回到首屏）則無作用中項目
        const first = sections.find((s) => visible.has(s.dataset.groupId ?? ''));
        setActive(first?.dataset.groupId ?? '');
      },
      { rootMargin: '-35% 0px -55% 0px' },
    );
    sections.forEach((s) => observer.observe(s));
  }
  window.addEventListener('resize', moveIndicator);
  doc.fonts?.ready.then(moveIndicator);

  // 3) 手機選單
  const setMenu = (open: boolean) => {
    if (!toggle || !menu) return;
    toggle.setAttribute('aria-expanded', String(open));
    toggle.setAttribute('aria-label', open ? '關閉選單' : '開啟選單');
    nav.toggleAttribute('data-menu-open', open);
  };
  toggle?.addEventListener('click', () => setMenu(toggle.getAttribute('aria-expanded') !== 'true'));
  menu?.querySelectorAll('a').forEach((a) => a.addEventListener('click', () => setMenu(false)));
  doc.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && nav.hasAttribute('data-menu-open')) {
      setMenu(false);
      toggle?.focus();
    }
  });
  doc.addEventListener('pointerdown', (event) => {
    if (nav.hasAttribute('data-menu-open') && !nav.contains(event.target as Node)) setMenu(false);
  });
  window.matchMedia('(min-width: 720px)').addEventListener('change', (e) => e.matches && setMenu(false));

  // 4) 搜尋按鈕：回到頂端並聚焦搜尋框
  searchBtn?.addEventListener('click', () => {
    setMenu(false);
    const input = doc.querySelector<HTMLInputElement>('[data-search-input]');
    window.scrollTo({ top: 0, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    input?.focus({ preventScroll: true });
  });
}
