/** 捲動進場與數字計數：用 IntersectionObserver，不依賴新的 CSS 功能。 */
const reduced = (): boolean => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export function initPortalMotion(doc: Document = document): void {
  if (!('IntersectionObserver' in window)) return;
  const root = doc.documentElement;
  const items = [...doc.querySelectorAll<HTMLElement>('.reveal')];

  // 同一個清單內的項目依序延遲，形成錯落進場
  const seen = new Map<Element, number>();
  for (const el of items) {
    const parent = el.parentElement ?? doc.body;
    const index = seen.get(parent) ?? 0;
    seen.set(parent, index + 1);
    el.style.setProperty('--d', String(Math.min(index, 6)));
  }

  root.dataset.reveal = 'on';
  const io = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const el = entry.target as HTMLElement;
        el.classList.add('is-in');
        el.querySelectorAll<HTMLElement>('[data-count]').forEach(countUp);
        io.unobserve(el);
      }
    },
    { threshold: 0.12, rootMargin: '0px 0px -6% 0px' },
  );
  items.forEach((el) => io.observe(el));
}

function countUp(el: HTMLElement): void {
  const target = Number(el.dataset.count);
  if (!Number.isFinite(target) || reduced()) return;
  const start = performance.now();
  const duration = 900;
  const tick = (now: number) => {
    const t = Math.min(1, (now - start) / duration);
    const eased = 1 - (1 - t) ** 3;
    el.textContent = String(Math.round(target * eased));
    if (t < 1) requestAnimationFrame(tick);
  };
  el.textContent = '0';
  requestAnimationFrame(tick);
}
