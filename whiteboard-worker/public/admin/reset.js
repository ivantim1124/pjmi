const el=id=>document.getElementById(id);
const scope=el('scope'), ip=el('ip'), result=el('result');
scope.onchange=()=>{
  el('target').hidden=ip.disabled=scope.value==='all';
  result.textContent='';
};
el('reset').onsubmit=async event=>{
  event.preventDefault();
  const target=scope.value==='all'?'全部使用者':ip.value.trim();
  if(!confirm('確定重置「'+target+'」今天的自動畫額度？')) return;
  const button=document.querySelector('button');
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
