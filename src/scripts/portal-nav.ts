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

  // 1) 捲動後顯示底線與閱讀進度
  const progress = nav.querySelector<HTMLElement>('[data-nav-progress]');
  let frame = 0;
  const onScroll = () => {
    nav.toggleAttribute('data-scrolled', window.scrollY > 8);
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      const max = doc.documentElement.scrollHeight - window.innerHeight;
      progress?.style.setProperty('--p', String(max > 0 ? Math.min(1, window.scrollY / max) : 0));
    });
  };
  window.addEventListener('scroll', onScroll, { passive: true });
  onScroll();

  // 1b) 下拉選單（桌機）：碰到分類就展開，內容在分類之間交叉淡入
  const mega = nav.querySelector<HTMLElement>('[data-mega]');
  const scrim = doc.querySelector<HTMLElement>('[data-scrim]');
  const triggers = [...nav.querySelectorAll<HTMLAnchorElement>('[data-mega-trigger]')];
  const panes = [...nav.querySelectorAll<HTMLElement>('[data-mega-pane]')];
  let megaId = '';
  let openTimer = 0;
  let closeTimer = 0;
  let pointerType = 'mouse';

  const showMega = (id: string) => {
    window.clearTimeout(closeTimer);
    megaId = id;
    nav.dataset.mega = 'open';
    scrim?.setAttribute('data-on', '');
    for (const t of triggers) t.setAttribute('aria-expanded', String(t.dataset.megaTrigger === id));
    for (const p of panes) p.toggleAttribute('data-active', p.dataset.megaPane === id);
  };
  const hideMega = () => {
    window.clearTimeout(openTimer);
    window.clearTimeout(closeTimer);
    if (!megaId) return;
    megaId = '';
    delete nav.dataset.mega;
    scrim?.removeAttribute('data-on');
    for (const t of triggers) t.setAttribute('aria-expanded', 'false');
    for (const p of panes) p.removeAttribute('data-active');
  };
  const scheduleHide = () => {
    window.clearTimeout(openTimer);
    window.clearTimeout(closeTimer);
    closeTimer = window.setTimeout(hideMega, 160);
  };

  if (mega) {
    for (const t of triggers) {
      const id = t.dataset.megaTrigger ?? '';
      t.addEventListener('pointerenter', (e) => {
        pointerType = e.pointerType;
        if (e.pointerType !== 'mouse') return;
        window.clearTimeout(closeTimer);
        window.clearTimeout(openTimer);
        openTimer = window.setTimeout(() => showMega(id), megaId ? 0 : 70);
      });
      t.addEventListener('pointerdown', (e) => (pointerType = e.pointerType));
      t.addEventListener('focus', () => {
        if (t.matches(':focus-visible')) showMega(id);
      });
      t.addEventListener('click', (e) => {
        // 觸控裝置：第一次點開下拉選單，再點一次才前往該區
        if (pointerType !== 'mouse' && megaId !== id) {
          e.preventDefault();
          showMega(id);
        } else {
          hideMega();
        }
      });
    }
    nav.addEventListener('pointerleave', (e) => e.pointerType === 'mouse' && scheduleHide());
    nav.addEventListener('pointerenter', (e) => e.pointerType === 'mouse' && window.clearTimeout(closeTimer));
    mega.addEventListener('click', (e) => {
      if ((e.target as Element).closest('a')) hideMega();
    });
    nav.addEventListener('focusout', (e) => {
      if (!nav.contains(e.relatedTarget as Node | null)) hideMega();
    });
    nav.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && megaId) {
        const id = megaId;
        hideMega();
        nav.querySelector<HTMLElement>(`[data-mega-trigger="${id}"]`)?.focus();
      } else if (e.key === 'ArrowDown' && (e.target as HTMLElement).matches('[data-mega-trigger]')) {
        const id = (e.target as HTMLElement).dataset.megaTrigger ?? '';
        showMega(id);
        const first = nav.querySelector<HTMLElement>(`[data-mega-pane="${id}"] a`);
        if (first) {
          e.preventDefault();
          first.focus();
        }
      }
    });
    scrim?.addEventListener('pointerdown', hideMega);
    window.addEventListener('scroll', () => megaId && pointerType !== 'mouse' && hideMega(), { passive: true });
  }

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
  window.matchMedia('(min-width: 720px)').addEventListener('change', (e) => {
    if (e.matches) setMenu(false);
    else hideMega();
  });

  // 4) 搜尋按鈕：回到頂端並聚焦搜尋框
  searchBtn?.addEventListener('click', () => {
    setMenu(false);
    hideMega();
    const input = doc.querySelector<HTMLInputElement>('[data-search-input]');
    window.scrollTo({ top: 0, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    input?.focus({ preventScroll: true });
  });
}
