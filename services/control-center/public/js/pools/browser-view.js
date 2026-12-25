// 服务端内置登录浏览器交互视图（嵌入登录弹窗，零浏览器插件、支持鼠标/滚轮/键盘/中文输入法/粘贴，登录完自动导入）。
import { api } from '../api.js';
import { h, icon, toast } from '../ui.js';

export function mountLoginBrowser({ platform, loginId, url, mode, proxyUrl, onDone, onClose }) {
  const root = h('div', { class: 'rb-wrap' });
  const urlEl = h('span', { class: 'rb-url clip' }, url || '');
  const statusEl = h('p', { class: 'faint rb-status', role: 'status' }, '正在服务器启动内置浏览器…');
  const errEl = h('p', { class: 'form-error', role: 'alert' });
  const canvas = h('canvas', { class: 'rb-canvas', width: '1024', height: '720', tabindex: '0', 'aria-label': '内置登录浏览器画面' });
  const ctx2d = canvas.getContext('2d');
  const quickInput = h('input', {
    type: 'text', class: 'rb-type-input', autocomplete: 'off', spellcheck: 'false',
    placeholder: '点击画面直接打字，或在这里输入/粘贴邮箱、密码、验证码后回车发送',
  });
  const captureBtn = h('button', { type: 'button', class: 'btn small solid' }, '我已登录，立即导入');
  const backBtn = h('button', { type: 'button', class: 'btn small quiet', title: '后退' }, '←');
  const reloadBtn = h('button', { type: 'button', class: 'btn small quiet', title: '刷新' }, icon('refresh'));
  const closeBtn = h('button', { type: 'button', class: 'btn small quiet' }, '退出内置浏览器');

  let bid = null, es = null, closed = false, lastMove = 0, viewW = 1024, viewH = 720, pendingDraw = null;

  const destroy = () => {
    if (closed) return;
    closed = true;
    if (es) { try { es.close(); } catch {} es = null; }
    if (bid) { const id = bid; bid = null; api.del(`browser/${encodeURIComponent(id)}`).catch(() => {}); }
  };

  const sendInput = (payload) => {
    if (!bid || closed) return;
    api.post(`browser/${encodeURIComponent(bid)}/input`, payload).catch(() => {});
  };

  const mapPoint = (ev) => {
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return { x: 0, y: 0 };
    return {
      x: Math.round((ev.clientX - rect.left) * (viewW / rect.width)),
      y: Math.round((ev.clientY - rect.top) * (viewH / rect.height)),
    };
  };

  canvas.addEventListener('mousedown', (ev) => {
    ev.preventDefault();
    canvas.focus();
    const { x, y } = mapPoint(ev);
    sendInput({ type: 'down', x, y, button: ev.button, clickCount: ev.detail || 1 });
  });
  canvas.addEventListener('mouseup', (ev) => {
    ev.preventDefault();
    const { x, y } = mapPoint(ev);
    sendInput({ type: 'up', x, y, button: ev.button, clickCount: ev.detail || 1 });
  });
  canvas.addEventListener('mousemove', (ev) => {
    const now = Date.now();
    if (now - lastMove < 50) return;
    lastMove = now;
    const { x, y } = mapPoint(ev);
    sendInput({ type: 'move', x, y });
  });
  canvas.addEventListener('wheel', (ev) => {
    ev.preventDefault();
    const { x, y } = mapPoint(ev);
    sendInput({ type: 'wheel', x, y, deltaX: ev.deltaX, deltaY: ev.deltaY });
  }, { passive: false });
  canvas.addEventListener('keydown', (ev) => {
    if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'v') return; // 让 paste 事件触发
    if (ev.key === 'Process' || ev.isComposing) return;
    ev.preventDefault();
    sendInput({ type: 'key', key: ev.key, ctrl: ev.ctrlKey, meta: ev.metaKey, alt: ev.altKey, shift: ev.shiftKey });
  });
  canvas.addEventListener('paste', (ev) => {
    const text = ev.clipboardData?.getData('text');
    if (text) { ev.preventDefault(); sendInput({ type: 'text', text }); }
  });

  const sendQuickText = () => {
    const text = quickInput.value;
    if (!text) return;
    quickInput.value = '';
    sendInput({ type: 'text', text });
    canvas.focus();
  };
  const sendBtn = h('button', { type: 'button', class: 'btn small', onclick: sendQuickText }, '发送到输入框');
  const enterBtn = h('button', { type: 'button', class: 'btn small quiet', title: '向页面发送回车键', onclick: () => { sendInput({ type: 'key', key: 'Enter' }); canvas.focus(); } }, '回车');
  quickInput.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') { ev.preventDefault(); sendQuickText(); }
  });
  backBtn.addEventListener('click', () => sendInput({ type: 'nav', action: 'back' }));
  reloadBtn.addEventListener('click', () => sendInput({ type: 'nav', action: 'reload' }));
  closeBtn.addEventListener('click', () => { destroy(); onClose?.(); });
  captureBtn.addEventListener('click', async () => {
    if (!bid || closed) return;
    errEl.textContent = '';
    captureBtn.disabled = true;
    statusEl.textContent = '正在抓取当前浏览器登录态并验证…';
    try {
      const res = await api.post(`browser/${encodeURIComponent(bid)}/capture`, {});
      if (res?.ok) { destroy(); onDone?.(res.message || '已自动导入账号'); return; }
      captureBtn.disabled = false;
      errEl.textContent = res?.error || '未检测到有效登录态，请确认已在上方页面登录成功。';
    } catch (e) {
      captureBtn.disabled = false;
      errEl.textContent = e.message || '导入失败，请先完成登录。';
    }
  });

  const drawFrame = (b64) => {
    pendingDraw = b64;
    const img = new Image();
    img.onload = () => {
      if (closed || pendingDraw !== b64) return;
      ctx2d.clearRect(0, 0, canvas.width, canvas.height);
      ctx2d.drawImage(img, 0, 0, canvas.width, canvas.height);
    };
    img.src = `data:image/jpeg;base64,${b64}`;
  };

  ctx2d.fillStyle = '#18181b';
  ctx2d.fillRect(0, 0, canvas.width, canvas.height);

  root.append(
    h('div', { class: 'rb-bar' },
      h('div', { class: 'rb-nav' }, backBtn, reloadBtn),
      urlEl,
      h('div', { class: 'rb-acts' }, captureBtn, closeBtn),
    ),
    h('div', { class: 'rb-stage' }, canvas),
    h('div', { class: 'rb-type' }, quickInput, sendBtn, enterBtn),
    statusEl,
    errEl,
  );

  (async () => {
    try {
      const started = await api.post('browser/start', { platform: platform.id, loginId, url, mode, proxyUrl });
      if (closed) { api.del(`browser/${encodeURIComponent(started.id)}`).catch(() => {}); return; }
      bid = started.id;
      viewW = started.width || 1024;
      viewH = started.height || 720;
      canvas.width = viewW;
      canvas.height = viewH;
      statusEl.textContent = '请在上方内置浏览器里登录，登录完成后会自动抓取导入并关闭窗口…';
      es = new EventSource(`api/browser/${encodeURIComponent(bid)}/stream`);
      es.addEventListener('frame', (ev) => {
        try { const d = JSON.parse(ev.data); if (d?.data) drawFrame(d.data); } catch {}
      });
      es.addEventListener('meta', (ev) => {
        try { const d = JSON.parse(ev.data); if (d?.url) urlEl.textContent = d.url; } catch {}
      });
      es.addEventListener('status', (ev) => {
        try { const d = JSON.parse(ev.data); if (d?.text) statusEl.textContent = d.text; } catch {}
      });
      es.addEventListener('done', (ev) => {
        let msg = '已自动导入账号';
        try { msg = JSON.parse(ev.data)?.message || msg; } catch {}
        destroy();
        onDone?.(msg);
      });
      es.addEventListener('closed', (ev) => {
        let reason = '内置浏览器已关闭';
        try { reason = JSON.parse(ev.data)?.reason || reason; } catch {}
        if (!closed) { destroy(); toast(reason, { bad: true }); onClose?.(); }
      });
      canvas.focus();
    } catch (e) {
      if (closed) return;
      errEl.textContent = e.message || '内置浏览器启动失败';
      statusEl.textContent = '';
    }
  })();

  return { el: root, destroy };
}
