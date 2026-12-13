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
el('usage').onsubmit=async event=>{
  event.preventDefault();
  const button=event.currentTarget.querySelector('button');
  const number=n=>n.toLocaleString('zh-TW');
  el('report').hidden=true;
  el('message').textContent='查詢中…';
  button.disabled=true;
  try {
    const res=await fetch('/admin/usage',{method:'POST',cache:'no-store',
      headers:{Authorization:'Bearer '+el('key').value.trim()}});
    if(!res.ok) {
      el('message').textContent=res.status===403?'管理員金鑰錯誤。':'暫時無法查詢。';
      return;
    }
    const {used,written,level,reason,stats,online,waiting}=await res.json();
    const count=stats.bodyHits+stats.packedRows+stats.rawRows;
    el('level').textContent=['正常運作','全局地圖節流','暫停新自動畫','暫停入場',reason==='writes'?'已鎖定（寫入）':'已鎖定（讀取）'][level];
    el('read').textContent='讀取估計 '+number(used)+' 列，距離白板停讀門檻還有 '+number(Math.max(0,4500000-used))+' 列';
    el('meter').value=used;
    el('write').textContent='寫入估計 '+number(written)+' 列，距離白板停寫門檻還有 '+number(Math.max(0,90000-written))+' 列';
    el('people').textContent='在線 '+online+' / 10 人，排隊 '+waiting+' 人';
    el('hit').textContent='後端筆跡記憶體命中率 '+(count?(100*stats.bodyHits/count).toFixed(1)+'%':'尚無樣本');
    el('saved').textContent='快照供應 '+number(stats.packedRows)+' 筆筆跡、'+number(stats.mapHits)+' 筆地圖摘要。';
    el('report').hidden=false;
    el('message').textContent='更新於 '+new Date().toLocaleTimeString('zh-TW');
  } catch { el('message').textContent='查詢失敗，請稍後重試。'; }
  finally { button.disabled=false; el('key').value=''; }
};
