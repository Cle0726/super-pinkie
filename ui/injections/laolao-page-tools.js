// Shared page controls. The native shell owns navigation and the history stack.
(() => {
  'use strict';
  const ns = window.Pinkie ||= {};
  if (ns.pageTools) return;
  const paths = {
    feedback: 'M5 5h14q2 0 2 2v10q0 2-2 2H5q-2 0-2-2V7q0-2 2-2ZM4 7l8 6 8-6',
    terminal: 'M4 5h16q2 0 2 2v10q0 2-2 2H4q-2 0-2-2V7q0-2 2-2Zm3 4 3 3-3 3m6 0h4',
    back: 'M10 5 3 12l7 7M3 12h17',
    mode: 'M3 18V9l5-4 4 4 4-4 5 4v9M8 12v6m8-6v6M3 21h18',
    style: 'M4 17 15.5 5.5a2.2 2.2 0 0 1 3 3L7 20l-4 1 1-4Zm9-9 3 3m-4 9h9',
    bell: 'M5 11a7 7 0 0 1 14 0v3l2 3H3l2-3Zm5 9q2 2 4 0M12 2v2',
    model: 'm12 2 9 5-9 5-9-5 9-5ZM3 11v6l9 5 9-5v-6m-9 1v10',
    shield: 'm12 2 8 3v6q0 7-8 11-8-4-8-11V5l8-3Zm-4 10 3 3 5-6',
    tone: 'M3 14v-4m4 9V5m5 17V2m5 15V7m4 7v-4',
    phone: 'M7 3h10q2 0 2 2v14q0 2-2 2H7q-2 0-2-2V5q0-2 2-2Zm4 15h2m-3-12h4',
    about: 'M21 12a9 9 0 1 1-9-9M12 11v6m0-10v.4M18 2v6m-3-3h6',
    network: 'M3 12a9 9 0 1 0 18 0 9 9 0 1 0-18 0ZM3 12h18M12 3q-8 9 0 18 8-9 0-18Z',
    key: 'M13 14a6 6 0 1 0-3-3l-7 7v3h4v-3h3Zm3-7h.1',
    warning: 'M10 4q2-3 4 0l8 14q1 2-2 2H4q-3 0-2-2Zm2 5v4m0 3v.2',
    alarm: 'M4 13a8 8 0 1 0 16 0 8 8 0 1 0-16 0ZM12 9v4l3 2M3 6l4-3m10 0 4 3',
    plug: 'M8 3v5m8-5v5M5 8h14v2a7 7 0 0 1-14 0Zm7 9v5',
    apps: 'M3 4h8v7H3Zm11 0h7v7h-7ZM3 14h8v6H3Zm14.5 0v6M14 17h7',
    recap: 'M20 15A9 9 0 0 1 9 4a9 9 0 1 0 11 11ZM17 3v6m-3-3h6',
    effects: 'M10 4q1 8 8 9-7 1-8 9-1-8-8-9 7-1 8-9ZM18 2v6m-3-3h6',
    render: 'M3 5h18v14H3ZM3 16l5-5 5 5 4-4 4 4M15 9h.2',
    history: 'M7 4h10q4 0 4 4v6q0 4-4 4h-6l-6 3v-4q-2-1-2-4V8q0-4 4-4Zm1 5h8m-8 4h5',
    warmup: 'M14 2 4 14h7l-1 8 10-12h-7Z',
    ink: 'M4 20 7 8l13-5-5 13-11 4Zm0 0 7-7m-1-1a1.4 1.4 0 1 0 2.8 0 1.4 1.4 0 0 0-2.8 0Z',
  };
  function putIcon(host, name) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const path = document.createElementNS(svg.namespaceURI, 'path');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('class', 'pinkie-page-mark');
    svg.setAttribute('aria-hidden', 'true');
    path.setAttribute('d', paths[name]);
    svg.append(path);
    host.append(svg);
  }
  function back(action, label) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'pinkie-page-back';
    button.setAttribute('aria-label', label);
    button.title = label + ' (Esc)';
    putIcon(button, 'back');
    button.append('返回');
    button.addEventListener('click', action);
    return button;
  }

  // Keep the title and dismissal control clear of the desktop window buttons.
  function anchorDialog(panel, anchor, closer, close) {
    const listeners = new AbortController();
    const {signal} = listeners;
    const place = () => {
      const rect = anchor.getBoundingClientRect();
      const left = Math.min(rect.left - 12, window.innerWidth - panel.offsetWidth - 8);
      const above = rect.top - panel.offsetHeight - 10;
      const below = rect.bottom + 10;
      const maxTop = window.innerHeight - panel.offsetHeight - 8;
      const top = above < 48 && below <= maxTop ? below : above;
      panel.style.left = Math.max(8, left) + 'px';
      panel.style.top = Math.max(48, Math.min(maxTop, top)) + 'px';
    };
    place();
    window.addEventListener('resize', place, {signal});
    window.addEventListener('pointerdown', event => {
      if (!panel.contains(event.target) && !anchor.contains(event.target)) close();
    }, {signal});
    window.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || event.isComposing) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      closer.click();
    }, {capture: true, signal});
    return listeners;
  }

  let session = '';
  const inPage = () => /^\/(?:settings|usage)(?:\/|$)/.test(location.pathname);
  function remember() {
    if (location.pathname === '/chat') session = new URLSearchParams(location.search).get('session') || '';
  }
  function returnToChat() {
    const shell = document.querySelector('openclaw-app-shell');
    const nav = [shell, shell?.context].find(owner => typeof owner?.navigate === 'function');
    const key = session || new URLSearchParams(location.search).get('session');
    const search = key ? '?session=' + encodeURIComponent(key) : '';
    if (nav) nav.navigate('chat', {search});
    else {
      history.pushState(history.state, '', '/chat' + search);
      window.dispatchEvent(new PopStateEvent('popstate', {state: history.state}));
    }
  }
  let control;
  function sync() {
    remember();
    if (!inPage()) {
      if (control?.isConnected) control.remove();
      return;
    }
    const header = document.querySelector('main.content .content-header');
    if (!header || control?.parentNode === header) return;
    control ||= back(returnToChat, '返回聊天');
    control.classList.add('pinkie-page-back--route');
    header.prepend(control);
  }
  ns.pageTools = Object.freeze({putIcon, back, sync, anchorDialog});
  // Capture the session before the router drops its search string. Existing
  // settings sync also covers redirects and late native renders.
  document.addEventListener('click', () => {
    remember();
    requestAnimationFrame(sync);
  }, true);
  window.addEventListener('popstate', () => requestAnimationFrame(sync));
  window.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || event.repeat || !inPage()) return;
    if (event.target?.closest?.('input,textarea,select,[contenteditable="true"],[role="combobox"]')) return;
    if (document.querySelector('dialog[open],.pinkie-art-page,html.laolao-laser-on,#pinkie-laser-settings')) return;
    const overlays = document.querySelectorAll('[role="dialog"],[role="menu"],[role="listbox"],[aria-modal="true"]');
    if ([...overlays].some(el => el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden')) return;
    event.preventDefault();
    returnToChat();
  });
  sync();
})();
