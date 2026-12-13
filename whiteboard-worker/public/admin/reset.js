const el=id=>document.getElementById(id);
const scope=el('scope'), ip=el('ip'), result=el('result');
scope.onchange=()=>{
  el('target').hidden=ip.disabled=scope.value==='all';
  result.textContent='';
};
el('reset').onsubmit=async event=>{
  event.preventDefault();
  if(!el('key').reportValidity()) return;
  const target=scope.value==='all'?'全部使用者':ip.value.trim();
  if(!confirm('確定重置「'+target+'」今天的自動畫額度？')) return;
  const button=event.currentTarget.querySelector('button');
  button.disabled=true;
  try {
    const response=await fetch('/admin/robot-reset',{method:'POST',
      headers:{Authorization:'Bearer '+el('key').value.trim(),'Content-Type':'application/json'},
      body:JSON.stringify({scope:scope.value,ip:ip.value.trim()})});
    result.textContent=response.ok && (await response.json()).ok ? target+' 已重置為 10 次。':
      response.status===403?'管理員金鑰錯誤。':'請確認 IP 格式。';
  } catch { result.textContent='未能確認重置結果，請檢查連線。'; }
  finally { button.disabled=false; el('key').value=''; }
};
const number=n=>n.toLocaleString('zh-TW');
const pct=(n,total)=>total?(100*n/total).toFixed(2)+'%':'尚無樣本';
const local=t=>new Date(t).toLocaleString('zh-TW',{timeZone:'Asia/Taipei',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false});
const hour=3600000;
let timer,manual=false;
function trend(data) {
  const {hours,start,now,reset,used,written}=data;
  const current=Math.floor(now/hour)%24;
  const rows=hours.slice(0,current+1);
  const peaks=[0,1].map(i=>Math.max(1,...rows.map(row=>row?.[i]||0)));
  const chart=el('chart');
  chart.replaceChildren();
  for(let i=current;i>=0;i--) {
    const line=document.createElement('div');
    line.className='hour';
    const label=document.createElement('b');
    label.textContent=String((i+8)%24).padStart(2,'0')+' 時';
    line.append(label);
    for(let k=0;k<2;k++) {
      const cell=document.createElement('span');
      const bar=document.createElement('progress');
      bar.max=peaks[k];
      bar.value=rows[i]?.[k]||0;
      bar.setAttribute('aria-label',label.textContent+(k?'寫入':'讀取'));
      cell.append(bar,rows[i]?number(rows[i][k]):'—');
      line.append(cell);
    }
    chart.append(line);
  }
  el('since').textContent='本期從 '+local(start)+' 起統計（台灣時間）';
  const room=Math.max(0,data.allowance-written);
  const paused=manual || data.reason || used>=3500000 || !room;
  el('robot-status').textContent=(paused?'暫停新自動畫':'自動畫開放中')+'　目前全板寫入門檻 '+number(data.allowance)+' 列，距門檻 '+number(room)+' 列。';
  el('robot-writes').textContent='自 '+local(data.robotSince)+' 起，自動畫建立任務與存筆跡估計寫入 '+number(data.robotWrites)+' 列（含相關清理與計量，分批保存）。';
  const remaining=[Math.max(0,4500000-used),Math.max(0,90000-written)];
  const safe=Math.floor(remaining[1]*hour/Math.max(1,reset-now));
  const base=data.baseline;
  const elapsed=base?now-base[0]:0;
  const rates=base?[used-base[1],written-base[2]].map(n=>Math.max(0,n)*hour/elapsed):null;
  const pace=rates?'近 '+Math.round(elapsed/60000)+' 分鐘平均每小時寫入 '+number(Math.round(rates[1]))+' 列。':'';
  el('pace').textContent=pace+'距重置前，平均每小時可寫入約 '+number(safe)+' 列。';
  const delays=rates?.map((rate,i)=>rate>0?remaining[i]*hour/rate:Infinity)??[Infinity,Infinity];
  const wait=Math.min(...delays);
  el('forecast').textContent=data.reason?'已達自動鎖定門檻。':manual?'手動鎖定中，暫停預測。':
    !rates?'近期樣本不足，需至少 15 分鐘才能估算。':
    now+wait>=reset?'若維持近期速度，重置前不會達到鎖定門檻。':
    '若維持近期速度，約在 '+local(now+wait)+'（台灣時間）達到'+(delays[0]<=delays[1]?'讀取':'寫入')+'鎖定門檻。流量或限流狀態改變時，時間會隨之變動。';
}
function show(data) {
  const {used,written,level,reason,stats,online,waiting,visitors,hits,misses,joins}=data;
  manual=data.manual;
  if(el('last-clear')) el('last-clear').textContent=data.lastClear?
    '上次清除（台灣時間）'+local(data.lastClear.at)+(data.lastClear.kind==='daily'?'，每日排程':'，管理員操作'):'每日清除時間為台灣時間 08:00。';
  el('level').textContent=reason?(reason==='writes'?'寫入已達上限':'讀取已達上限'):manual?'管理員已鎖定':['正常運作','全局地圖節流','暫停新自動畫','暫停入場'][level];
  el('meter').value=used;
  el('writeMeter').value=written;
  el('readPct').textContent=pct(used,4500000);
  el('writePct').textContent=pct(written,90000);
  el('read').textContent=number(used)+' 列，剩餘 '+number(Math.max(0,4500000-used))+' 列';
  el('write').textContent=number(written)+' 列，剩餘 '+number(Math.max(0,90000-written))+' 列';
  el('people').textContent='今日訪客 '+number(visitors)+(visitors>=10000?'+':'')+'　在線 '+online+' / 10　排隊 '+waiting;
  el('local').textContent='裝置快取重用 '+number(data.local??0)+' 次';
  el('cdn').textContent=hits+misses+joins===0?'CDN 尚未收到網路請求樣本':'CDN 命中率 '+pct(hits,hits+misses+joins)+'　命中 '+number(hits)+' ／ 未命中 '+number(misses)+' ／ 合併 '+number(joins);
  el('hit').textContent=stats.bodyHits+stats.packedRows+stats.rawRows===0?'後端尚無筆跡讀取樣本':'後端筆跡記憶體命中率 '+pct(stats.bodyHits,stats.bodyHits+stats.packedRows+stats.rawRows);
  el('saved').textContent='快照供應 '+number(stats.packedRows)+' 筆筆跡、'+number(stats.mapHits)+' 筆地圖摘要。';
  el('access').textContent=manual?'手動鎖定中。':'目前未設定手動鎖定。';
  el('toggle').textContent=manual?'解除手動鎖定':'手動鎖定白板';
  el('toggle').classList.toggle('danger',!manual);
  trend(data);
  clearInterval(timer);
  const until=Date.now()+data.reset-data.now;
  function tick(){
    const sec=Math.max(0,Math.ceil((until-Date.now())/1000));
    el('clock').textContent=sec?[Math.floor(sec/3600),Math.floor(sec/60)%60,sec%60].map(n=>String(n).padStart(2,'0')).join(':'):'已換日，請重新查詢';
    if(!sec) clearInterval(timer);
  }
  timer=setInterval(tick,1000);
  tick();
  el('report').hidden=false;
  el('message').textContent='更新於 '+local(data.now)+'（台灣時間）';
}
async function query(change=false) {
  const key=el('key');
  if(!key.reportValidity()) { key.focus(); return; }
  if(change && !confirm(manual?'解除手動鎖定？每日額度保護仍有效。':'確定鎖定白板？所有在線和排隊使用者都會被中斷。')) return;
  const submit=el('usage').querySelector('button');
  submit.disabled=el('toggle').disabled=true;
  el('message').textContent='處理中…';
  try {
    const res=await fetch(change?'/admin/lock':'/admin/usage',{method:'POST',cache:'no-store',
      headers:{Authorization:'Bearer '+key.value.trim(),'Content-Type':'application/json'},
      body:change?JSON.stringify({locked:!manual}):undefined});
    if(!res.ok) throw Error(res.status===403?'管理員金鑰錯誤。':'請重新查詢狀態。');
    show(await res.json());
  } catch(e) {
    el('report').hidden=true;
    el('message').textContent=e.message==='管理員金鑰錯誤。'?e.message:'未能確認狀態，請重新查詢。';
  } finally { key.value='';submit.disabled=el('toggle').disabled=false; }
}
el('usage').onsubmit=e=>{e.preventDefault();query();};
el('toggle').onclick=()=>query(true);

el('clear-board')?.addEventListener('submit',async event=>{
  event.preventDefault();
  const key=el('clear-key'), result=el('clear-result'), button=event.currentTarget.querySelector('button');
  if(button.disabled) return;
  if(!confirm('永久清空所有人的畫作與全局地圖？此操作無法復原。')) {
    key.value='';
    return;
  }
  button.disabled=true;
  result.textContent='清除中…';
  try {
    const response=await fetch('/admin/clear',{method:'POST',cache:'no-store',
      headers:{Authorization:'Bearer '+key.value.trim()}});
    if(!response.ok) {
      result.textContent=response.status===403?'管理員金鑰錯誤。':'目前無法清除，請確認白板額度。';
      return;
    }
    const data=await response.json();
    result.textContent='已清除畫布，已通知 '+data.connections+' 個連線。';
    el('last-clear').textContent='已手動清除，請重新查詢最新用量。';
  } catch { result.textContent='無法確認結果，請先查詢上次清除時間。'; }
  finally { key.value='';button.disabled=false; }
});
