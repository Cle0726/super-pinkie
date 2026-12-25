// 碧琪登录助手 content script：仅在中控台页面运行，桥接页面与扩展后台（不存任何凭据）。
(() => {
  const VERSION = chrome.runtime.getManifest().version || '1.0.0';
  const mark = () => {
    if (document.documentElement) {
      document.documentElement.dataset.pinkieExt = VERSION;
      window.dispatchEvent(new CustomEvent('pinkie-ext-ready', { detail: { version: VERSION } }));
    }
  };
  mark();
  document.addEventListener('DOMContentLoaded', mark, { once: true });

  window.addEventListener('message', (event) => {
    if (event.source !== window || event.origin !== window.location.origin) return;
    const msg = event.data;
    if (!msg || msg.type !== 'PINKIE_EXT_REQ' || !msg.reqId) return;
    chrome.runtime.sendMessage(msg, (response) => {
      const err = chrome.runtime.lastError;
      window.postMessage({
        type: 'PINKIE_EXT_RES',
        reqId: msg.reqId,
        ok: !err && Boolean(response?.ok),
        payload: response?.payload,
        error: err ? err.message : response?.error,
      }, window.location.origin);
    });
  });

  chrome.runtime.onMessage.addListener((msg) => {
    if (!msg || msg.type !== 'PINKIE_EXT_EVENT') return;
    window.postMessage(msg, window.location.origin);
  });
})();
