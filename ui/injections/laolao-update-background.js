// One silent download per WebView. The native updater owns signature checking,
// package reuse and the final integrity check. Only the dialog may apply a build.
(() => {
  'use strict';
  const pinkie = window.Pinkie ||= {};
  let ui, lastNotice = '';
  const key = 'pinkie-update-ready-notified-v1';
  const updateButton = () => document.querySelector('#pinkie-native-window-controls [data-act="update"]');
  const labels = new WeakMap();
  function parts(version) {
    const match = /^v?(\d{1,9}(?:\.\d{1,9}){0,3})$/.exec(String(version || '').trim());
    return match ? match[1].split('.').map(Number).concat(0,0,0).slice(0,4) : null;
  }
  function newer(target, current) {
    const a = parts(target), b = parts(current);
    if (!a || !b || !b.some(Boolean)) return false;
    const at = a.findIndex((n,i) => n !== b[i]);
    return at >= 0 && a[at] > b[at];
  }
  // Development checkouts can lack a version; keep their manual update flow.
  function isOffer(info) {
    return !!info?.available && (!parts(info.currentVersion)?.some(Boolean) || newer(info.version,info.currentVersion));
  }
  function clearReady() {
    document.getElementById('pinkie-update-ready')?.remove();
    const button = updateButton();
    if (!button) return;
    button.classList.remove('has-update');
    for (const [name,value] of labels.get(button) || []) {
      if (value === null) button.removeAttribute(name);
      else button.setAttribute(name,value);
    }
    labels.delete(button);
  }
  function ready(info) {
    if (!info?.ready || !parts(info.version)) return;
    const button = updateButton();
    if (button && !labels.has(button)) {
      labels.set(button,['title','aria-label'].map(name=>[name,button.getAttribute(name)]));
    }
    const text = '新版 ' + info.version + ' 已就绪，点击查看安装选项';
    button?.classList.add('has-update');
    button?.setAttribute('title', text);
    button?.setAttribute('aria-label', text);
    let previous = lastNotice;
    try { previous ||= localStorage.getItem(key); } catch {}
    if (previous && !newer(info.version,previous)) return;
    lastNotice = info.version;
    try { localStorage.setItem(key,lastNotice); } catch {}
    if (ui.node() || !document.body) return;
    // No modal, autofocus, or automatic restart. Keep the update entry usable
    // even when the notice expires or the application is reopened.
    document.getElementById('pinkie-update-ready')?.remove();
    const toast = document.createElement('button');
    toast.id = 'pinkie-update-ready';
    toast.type = 'button';
    toast.textContent = '新版 ' + info.version + ' 已下载并校验 · 查看更新';
    toast.setAttribute('aria-live','polite');
    toast.style.cssText = 'position:fixed;top:52px;right:16px;max-width:calc(100vw - 32px);z-index:2147483001;padding:10px 16px;border:1px solid #8884;border-radius:12px;background:var(--metre-surface,var(--card,#fff));color:var(--metre-text,var(--text,#26222a));box-shadow:0 5px 24px #0002;font:inherit;font-size:13px;cursor:pointer';
    toast.onclick = () => { toast.remove(); window.__pinkieUpdateDialog.open(); };
    document.body.append(toast);
    setTimeout(() => toast.remove(), 9000);
  }
  async function run(offer, retries = 8) {
    if (offer && retries && (!ui || !ui.supported())) {
      setTimeout(() => run(offer, retries - 1), 500);
      return;
    }
    if (!ui || !ui.supported() || ui.state.busy || ui.node()) return;
    const {state, api, paint} = ui;
    let previous = state.stage === 'ready' ? state.info : null;
    const preferred = state.route;
    const routes = [preferred, preferred === 'mirror' ? 'official' : 'mirror'];
    state.busy = true;
    state.stage = 'check';
    state.progress = null;
    state.errorMessage = '';
    try {
      for (const route of routes) {
        try {
          const info = offer && (offer.route || 'official') === route ? offer : await api().check_for_updates(route);
          if (!info || info.temporaryError) continue;
          // Network errors and lagging mirrors don't invalidate a checked package.
          // Only discard it when the installed version itself has caught up.
          if (previous && parts(info.currentVersion)?.some(Boolean) && !newer(previous.version,info.currentVersion)) {
            previous = state.info = null;
            clearReady();
          }
          if (info.supported === false || !info.available || !newer(info.version,info.currentVersion)) {
            if (offer && newer(offer.version,offer.currentVersion) && (offer.route || 'official') !== route) continue;
            state.stage = 'current';
            break;
          }
          if (previous && !newer(info.version,previous.version)) break;
          state.info = info;
          state.route = route;
          state.notesOpen = false;
          state.stage = 'download';
          paint();
          const result = info.ready ? info : await api().prepare_update(route);
          if (!result?.ready || !newer(result.version,info.currentVersion)) continue;
          state.info = {...info,...result};
          state.stage = 'ready';
          ready(state.info);
          return;
        } catch { /* try the alternate trusted route, never install on error */ }
      }
      state.info = previous;
      state.route = preferred;
      if (previous) state.stage = 'ready';
      else if (state.stage !== 'current') { state.stage = 'error'; state.errorAt = 0; }
    } finally {
      state.busy = false;
      paint();
    }
  }
  function bind(controller) {
    ui = controller;
    if (window.__pinkieMacUpdaterV2 && window.webkit?.messageHandlers?.laolaoUpdate) {
      const tick = async () => { await run(); setTimeout(tick,7200000); };
      setTimeout(tick,15000);
    }
  }
  pinkie.updates = Object.freeze({run,ready,bind,isOffer});
})();
