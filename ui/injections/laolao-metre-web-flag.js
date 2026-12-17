/* laolao-metre-web-flag —— 设置「连接」卡片里的新版 Metre 开关与一键回退。
 * 与 laolao-metre-engine.js 的设置插槽同一套契约：.pinkie-user-settings__engines
 * 宿主带 pinkieKit = {row, setPressed}，建好后发 pinkie:settings-engines。
 * 默认关闭；状态读不到时保持关闭；只有 metre 模式才跳新版前台。 */
(() => {
  'use strict';
  const rpc = (method, params = {}, timeout = 8000) => typeof window.__laolaoSidebar?.gwRequest === 'function'
    ? window.__laolaoSidebar.gwRequest(method, params, timeout) : Promise.reject(new Error('还没连上本机服务'));
  const STATUS_OFF = '当前为旧版界面（默认关闭）';
  const STATUS_ON = '新版 Metre 已开启（实验性）';
  const STATUS_BACK = '已回退到原版 Metre 界面';
  const STATUS_UNKNOWN = '无法读取开关状态，已保持默认关闭（旧版界面）';
  const ACTION_ERROR = '操作失败，请稍后重试';

  function mount(host) {
    if (!host || host.dataset?.pkMetreWebFlag === '1' || typeof host.pinkieKit?.row !== 'function') return;
    host.dataset.pkMetreWebFlag = '1';
    const kit = host.pinkieKit;
    const line = kit.row(host, '新版 Metre（实验性）',
      '默认关闭。开启后进入新版独立前台（/metre/）；随时可一键关闭并立即回退到原版界面，五个老模式不受影响。');
    const controls = document.createElement('div');
    controls.className = 'pinkie-user-settings__segments';
    controls.dataset.pkMetreWebControls = '1';
    line.control.append(controls);
    const choice = (label, action, aria) => {
      const b = document.createElement('button');
      b.className = 'pinkie-user-settings__choice';
      b.type = 'button';
      b.textContent = label;
      b.dataset.pkMetreWebAction = action;
      b.setAttribute('aria-label', aria);
      controls.append(b);
      return b;
    };
    const enableBtn = choice('开启新版', 'enable', '开启新版 Metre（实验性）');
    const rollbackBtn = choice('关闭（回退旧版）', 'rollback', '关闭新版 Metre 并回退旧版');
    const note = document.createElement('p');
    note.className = 'pinkie-user-settings__soft-note';
    note.dataset.pkMetreWebStatus = '1';
    note.setAttribute('role', 'status');
    note.setAttribute('aria-live', 'polite');
    note.textContent = STATUS_OFF;
    host.append(note);

    let enabled = false;
    let busy = false;
    let writeConfirmed = false;
    let writeError = '';
    const setPressed = (button, pressed) => {
      if (typeof kit.setPressed === 'function') kit.setPressed(button, pressed);
      else button.setAttribute('aria-pressed', pressed ? 'true' : 'false');
    };
    const paint = () => {
      setPressed(enableBtn, enabled);
      setPressed(rollbackBtn, !enabled);
      enableBtn.disabled = busy;
      rollbackBtn.disabled = busy;
      note.textContent = note.pkMessage || STATUS_OFF;
    };
    const say = (text) => { note.pkMessage = text; paint(); };
    setPressed(enableBtn, false);
    setPressed(rollbackBtn, true);
    paint();

    const errorText = (result, error) => (typeof result?.error === 'string' && result.error)
      || (typeof error?.message === 'string' && error.message) || ACTION_ERROR;

    async function syncStatus() {
      let result;
      try {
        result = await rpc('pinkie.metreWeb.status', {}, 8000);
      } catch {
        result = null;
      }
      // 初始读取只发生一次；成功写入后，即使旧读取报错也不能覆盖新状态。
      if (writeConfirmed) return;
      if (!result || typeof result !== 'object' || typeof result.enabled !== 'boolean' || result.ok === false) {
        say(writeError || STATUS_UNKNOWN);
        return;
      }
      enabled = result.enabled;
      // 若写入失败，初始读取仍能校准按钮，但保留操作失败的提示。
      say(writeError || (enabled ? STATUS_ON : STATUS_OFF));
    }

    async function act(next) {
      if (busy) return;
      busy = true;
      paint();
      let result;
      let error;
      try {
        result = await rpc('pinkie.metreWeb.set', {enabled: next}, 8000);
      } catch (caught) {
        error = caught;
      } finally {
        busy = false;
      }
      if (error || !result || typeof result !== 'object' || result.ok === false || result.enabled !== next) {
        writeError = errorText(result, error);
        say(writeError);
        return;
      }
      writeConfirmed = true;
      writeError = '';
      enabled = next;
      if (next === true) {
        say(STATUS_ON);
        if (document.documentElement?.getAttribute('data-laolao-mode') === 'metre') window.location.assign('/metre/');
      } else {
        say(STATUS_BACK);
        const p = String(window.location?.pathname || '');
        if (p === '/metre' || p.startsWith('/metre/')) window.location.assign('/');
      }
      paint();
    }

    enableBtn.addEventListener('click', () => { void act(true); });
    rollbackBtn.addEventListener('click', () => { void act(false); });
    void syncStatus();
  }

  window.addEventListener('pinkie:settings-engines', (event) => mount(event?.detail?.host));
  document.querySelectorAll('.pinkie-user-settings__engines').forEach(mount);
})();
