chrome.runtime.sendMessage({ type: 'PINKIE_POPUP_REQ', action: 'detect' }, (res) => {
  const ul = document.getElementById('list');
  if (!res?.ok) { ul.innerHTML = '<li>检测失败</li>'; return; }
  ul.innerHTML = '';
  for (const [id, info] of Object.entries(res.platforms || {})) {
    const li = document.createElement('li');
    const left = document.createElement('span');
    left.textContent = info.name;
    const right = document.createElement('span');
    if (info.hasAuth) {
      const btn = document.createElement('button');
      btn.className = 'mini';
      btn.textContent = '去导入';
      btn.onclick = () => chrome.runtime.sendMessage({ type: 'PINKIE_POPUP_REQ', action: 'open-console', platform: id });
      right.append(btn);
    } else {
      right.className = 'no';
      right.textContent = '未登录';
    }
    li.append(left, right);
    ul.append(li);
  }
});
document.getElementById('open').onclick = () => chrome.runtime.sendMessage({ type: 'PINKIE_POPUP_REQ', action: 'open-console' });
