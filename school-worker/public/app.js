const subjects = [['國文',4],['英文',4],['數學',4],['物理',2],['化學',2],['公民',2],['歷史',2],['地理',2]];
const $ = (id) => document.getElementById(id);
$('subjects').innerHTML = subjects.map(([name, credit]) => `<label class="subject"><span>${name}<small>${credit} 學分</small></span><input type="number" min="0" max="100" step="any" inputmode="decimal" placeholder="—" aria-label="${name}成績"></label>`).join('');
const score = input => input.value.trim() === '' ? null : Number(input.value);
function valid(input) { const n = score(input); return n === null || (Number.isFinite(n) && n >= 0 && n <= 100); }
function mark(input) { const ok = valid(input); input.setAttribute('aria-invalid', String(!ok)); return ok; }
function updateAverage() {
  const inputs = [...$('subjects').querySelectorAll('input')];
  if (!inputs.map(mark).every(Boolean)) { $('average').textContent = '—'; $('average-detail').textContent = '請輸入 0–100 的分數'; return; }
  let total = 0, credits = 0, count = 0;
  inputs.forEach((input, i) => { const n = score(input); if (n !== null) { total += n * subjects[i][1]; credits += subjects[i][1]; count++; } });
  $('average').textContent = credits ? (total / credits).toFixed(2) : '—';
  $('average-detail').textContent = credits ? `已計入 ${count} 科 · 共 ${credits} 學分` : '輸入成績後自動計算';
}
function required(first, second, regular, passing) { return (passing - first * .2 - second * .2 - regular * .3) / .3; }
function formatRequired(value) {
  if (value <= 1e-9) return '0 分即可';
  if (value > 100 + 1e-9) return '無法達標';
  return `${(Math.ceil((value - 1e-9) * 100) / 100).toFixed(2)} 分`;
}
function updateTarget() {
  const ids = ['first','second','regular','passing']; const inputs = ids.map($); const ok = inputs.map(mark).every(Boolean);
  const [first, second, regular, passing] = inputs.map(score);
  if (!ok || first === null || second === null || passing === null) {
    $('needed').textContent = '—'; $('needed-detail').textContent = !ok ? '請輸入 0–100 的分數' : '請輸入前兩次段考成績及及格門檻';
    $('relationship').innerHTML = '<p class="placeholder">輸入前兩次成績後，顯示分數對照表。</p>'; return;
  }
  if (regular === null) { $('needed').textContent = '查看對照表'; $('needed-detail').textContent = '平時成績留白，三段目標會隨平時成績改變。'; }
  else { const n = required(first, second, regular, passing); $('needed').textContent = formatRequired(n); $('needed-detail').textContent = n > 100 + 1e-9 ? '即使三段考 100 分，總成績仍未達門檻。' : n <= 1e-9 ? '依目前成績，三段考 0 分也能達到門檻。' : '此為達到及格門檻所需的最低分數。'; }
  const rows = Array.from({length:11}, (_,i) => i*10).map(n => `<div class="relation-row"><span>${n} 分</span><strong>${formatRequired(required(first, second, n, passing))}</strong></div>`).join('');
  $('relationship').innerHTML = `<div class="relation-label"><span>平時成績</span><span>三段至少</span></div>${rows}`;
}
document.addEventListener('input', e => { if (e.target.closest('#subjects')) updateAverage(); else if (['first','second','regular','passing'].includes(e.target.id)) updateTarget(); });
updateAverage(); updateTarget();
