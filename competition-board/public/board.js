const grid = document.querySelector('#competition-grid');
const preview = JSON.parse(grid?.dataset.preview || '[]');
let competitions = [];
let activeFilter = 'all';

const escapeHtml = (value) => value.replace(/[&<>'"]/g, (character) => ({
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  "'": '&#39;',
  '"': '&quot;',
})[character] || character);

const statusLabel = (status) => ({
  upcoming: '即將開始',
  completed: '已完成',
  archived: '紀錄保存',
})[status] || '其他';

const pad = (n) => String(n).padStart(2, '0');
const parseDate = (text) => {
  const t = String(text || '').replace(/[\u2010-\u2015\u2212]/g, '-');
  let m = t.match(/(\d{4})\s*[\/\-.]\s*(\d{1,2})\s*[\/\-.]\s*(\d{1,2})/);
  if (m) return { y: +m[1], m: +m[2], d: +m[3] };
  m = t.match(/(\d{2,4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日/);
  if (m) return { y: +m[1] < 200 ? +m[1] + 1911 : +m[1], m: +m[2], d: +m[3] };
  m = t.match(/(\d{1,2})\s*月\s*(\d{1,2})\s*日/);
  if (m) return { y: 0, m: +m[1], d: +m[2] };
  return null;
};
const dateKey = (p) => (p ? (p.y || 9999) * 10000 + p.m * 100 + p.d : Infinity);
const statusRank = { upcoming: 0, completed: 1, archived: 2 };

const render = () => {
  if (!grid) return;
  const filtered = (activeFilter === 'all' ? competitions : competitions.filter((item) => item.status === activeFilter))
    .map((item) => ({ item, date: parseDate(item.eventDate) }))
    .sort((a, b) => (statusRank[a.item.status] ?? 3) - (statusRank[b.item.status] ?? 3)
      || (a.item.status === 'upcoming' ? dateKey(a.date) - dateKey(b.date) : 0));
  grid.innerHTML = filtered.length
    ? filtered.map(({ item, date }) => {
      const lines = String(item.eventDate || '').split(/\n+/).map((line) => line.trim()).filter(Boolean);
      const dateBlock = date
        ? `<div class="competition-date"><strong>${pad(date.m)}/${pad(date.d)}</strong><span>${date.y ? date.y : '年份待補'}</span></div>`
        : '<div class="competition-date competition-date--none">日期待補</div>';
      return `
      <article class="competition-card ${item.featured ? 'competition-card--featured' : ''}">
        ${dateBlock}
        <div class="competition-body">
          <div class="competition-card-top">
            <span class="status-pill status-pill--${escapeHtml(item.status)}">${escapeHtml(statusLabel(item.status))}</span>
            <span class="card-index">${escapeHtml(item.category || '比賽')}</span>
          </div>
          <h3>${escapeHtml(item.title)}</h3>
          <dl class="card-details">
            <div><dt>時程</dt><dd class="schedule">${lines.length ? lines.map((line) => `<span>${escapeHtml(line)}</span>`).join('') : '日期待補'}</dd></div>
            <div><dt>地點</dt><dd>${escapeHtml(item.location || '地點待補')}</dd></div>
          </dl>
          ${item.link ? `<a class="card-link" href="${escapeHtml(item.link)}" target="_blank" rel="noopener noreferrer">活動簡章／連結 <span aria-hidden="true">↗</span></a>` : ''}
        </div>
      </article>`;
    }).join('')
    : '<div class="board-empty"><strong>尚無符合條件的公開比賽</strong></div>';
};

const load = async () => {
  try {
    const response = await fetch('/api/competitions', { credentials: 'same-origin' });
    if (!response.ok) throw new Error('API unavailable');
    competitions = await response.json();
  } catch {
    competitions = preview;
  }
  render();
};

document.querySelectorAll('[data-filter]').forEach((button) => {
  button.addEventListener('click', () => {
    activeFilter = button.dataset.filter || 'all';
    document.querySelectorAll('[data-filter]').forEach((item) => {
      const selected = item === button;
      item.classList.toggle('is-active', selected);
      item.setAttribute('aria-pressed', String(selected));
    });
    render();
  });
});

load();
