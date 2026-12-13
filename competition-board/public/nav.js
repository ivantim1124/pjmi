/* 頂部選單：捲動超過 8px 後才顯示底線（data-scrolled）。外部檔案，符合 CSP。 */
(() => {
  const nav = document.querySelector('[data-nav]');
  if (!nav) return;
  const update = () => nav.toggleAttribute('data-scrolled', window.scrollY > 8);
  window.addEventListener('scroll', update, { passive: true });
  update();
})();
