/* 通用按钮收进工具箱。非默认状态的按钮留在输入框旁，菜单把点击转给原按钮。 */
(() => {
  'use strict';
  if (window.__pinkieComposerTray) return;
  const root = document.documentElement;
  const svg = body => `<svg class="pinkie-ic" viewBox="0 0 24 24" aria-hidden="true">${body}</svg>`;
  const ICON = {
    // 礼物盒：盒身和盖子是细线，蝴蝶结是粉的；悬停时盖子抬一下。
    tray: svg('<path d="M5.2 11.4h13.6v8.100H5.2z"/><path d="M12 11.4v8.100" opacity=".55"/>'
      + '<g class="pk-lid"><path d="M4 7.900h16v3.500H4z"/>'
      + '<path class="pk-a" d="M12 7.900c-1.500-3.300-5.200-3.400-5-1.300.2 1.500 3 1.600 5 1.300zM12 7.900c1.500-3.300 5.200-3.400 5-1.300-.2 1.500-3 1.600-5 1.300z"/></g>'),
    file: svg('<path d="M7 3.500h7l4 4v13H7z"/><path d="M14 3.500v4h4"/><path class="pk-a" d="M12 11v5.500M9.300 13.700h5.400"/>'),
    web: svg('<circle cx="12" cy="12" r="8"/><path d="M4 12h16" opacity=".6"/><path class="pk-a" d="M12 4c2.700 2.500 2.700 13.500 0 16"/><path d="M12 4c-2.700 2.500-2.700 13.500 0 16" opacity=".6"/>'),
    style: svg('<path d="M5 19.500l3.600-.8L19 8.300a1.900 1.900 0 0 0-2.700-2.700L5.900 16z"/><path class="pk-a" d="M14.600 7.300l2.700 2.700"/>'),
    research: svg('<circle cx="10.500" cy="10.500" r="6.200"/><path d="M15.300 15.300L20 20"/>'
      + '<path class="pk-f" d="M10.500 7.300c.3 1.900 1.100 2.700 3 3-1.900.3-2.700 1.100-3 3-.3-1.900-1.100-2.700-3-3 1.900-.3 2.700-1.100 3-3z"/>'),
    webgpt: svg('<rect x="3.500" y="5.500" width="17" height="12" rx="2.200"/><path d="M9 20.500h6"/><path class="pk-a" d="M8.500 11.500h3M14 11.500h1.500"/>'),
    split: svg('<rect x="3.500" y="5" width="17" height="14" rx="2.200"/><path class="pk-a" d="M12 5v14"/>'),
    sbs: svg('<rect x="3.500" y="5" width="7.200" height="14" rx="1.800"/><rect x="13.300" y="5" width="7.200" height="14" rx="1.800"/><path class="pk-a" d="M8.600 12h6.800M10.200 10.300L8.600 12l1.600 1.700M13.800 10.300l1.600 1.700-1.600 1.700"/>'),
  };
  const text = node => (node?.textContent || '').replace(/\s+/g, ' ').trim();
  const ROWS = [
    {key: 'web', group: 'session', icon: ICON.web, name: '联网搜索', hint: '要最新信息时先搜再答',
      find: input => input.querySelector('.pinkie-chip--web'),
      state: node => ({kind: 'switch', on: node.getAttribute('aria-pressed') !== 'false'})},
    {key: 'style', group: 'session', icon: ICON.style, name: '回答风格', hint: '只管写法，不改做事的方式',
      find: input => input.querySelector('.pinkie-chip--style'),
      state: node => ({kind: 'value', value: text(node).replace(/^风格[:：]\s*/, '').replace(/\s*▾$/, '') || '默认'}), closes: true},
    {key: 'research', group: 'session', icon: ICON.research, name: '深度研究', hint: '下一条消息查资料，写成带来源的报告',
      find: input => input.querySelector('.laolao-research-btn'),
      state: node => ({kind: 'switch', on: node.classList.contains('is-on')})},
    {key: 'sidebyside', group: 'session', icon: ICON.sbs, name: '并排答', get hint() { return root.getAttribute('data-laolao-mode') === 'metre' ? '下一拍两个模型对着写' : '下一句用两个模型同时答'; },
      find: input => window.Pinkie?.sideBySide?.supported?.() === false ? null : input.querySelector('.pinkie-sbs-toggle'), state: node => ({kind: 'switch', on: node.getAttribute('aria-pressed') === 'true'})}, // 内核用不了时整行不出现，接好了自己回来。
    {key: 'webgpt', group: 'session', icon: ICON.webgpt, name: '网页 GPT 协作', hint: '需要时由碧琪后台调用，不自动转发',
      find: input => input.querySelector('.laolao-web-gpt-collab'),
      state: node => ({kind: 'switch', on: node.classList.contains('is-active')}),
      more: [{label: n => n.dataset?.webSignedIn === '1' ? '已登录' : '登录', signed: n => n.dataset?.webSignedIn === '1', title: n => n.dataset?.webSignedIn === '1' ? '已登录 ChatGPT 会员账号 · 点击查看或切换' : '登录 ChatGPT 会员账号', run: node => node.dispatchEvent(new Event('pinkie:web-login'))}, {label: '管理', title: '管理网页 GPT 协作', run: node => node.dispatchEvent(new MouseEvent('dblclick', {bubbles: true, cancelable: true}))}]},
    ...[['gemini','Gemini'],['doubao','豆包'],['deepseek','DeepSeek']].map(([id,label]) => ({
      key: 'web'+id, group: 'session', icon: id === 'gemini' ? svg('<path d="M12 2Q13 11 22 12Q13 13 12 22Q11 13 2 12Q11 11 12 2Z"/>') : ICON.webgpt,
      name: '网页 ' + label + ' 协作', hint: '需要时由碧琪后台调用，不自动转发',
      find: input => input.querySelector('[data-web-provider="'+id+'"]'),
      state: node => ({kind: 'switch', on: node.classList.contains('is-active')}),
      more: [{label: n => n.dataset?.webSignedIn === '1' ? '已登录' : '登录', signed: n => n.dataset?.webSignedIn === '1', title: n => n.dataset?.webSignedIn === '1' ? '已登录 ' + label + ' 会员账号 · 点击查看或切换' : '登录 ' + label + ' 会员账号', run: node => node.dispatchEvent(new Event('pinkie:web-login'))}, {label: '新对话', title: '新开 ' + label + ' 网页对话，保留旧记录', run: node => node.dispatchEvent(new Event('pinkie:new-chat'))}],
    })),
    {key: 'split', group: 'window', icon: ICON.split, name: '拆分视图', hint: '两个会话并排放',
      find: input => input.querySelector('.chat-open-split-view'),
      state: node => ({kind: 'switch', on: node.getAttribute('aria-pressed') === 'true'}), closes: true},
  ];
  const GROUP_TITLE = {attach: '添加', session: '这个会话', window: '窗口'}, ATTACH_LABEL = {'take photo': '拍照', photo: '图片', file: '文件'};

  let menu = null, anchor = null, timer = 0, signature = '', forwarded = null;
  const inputOf = node => node?.closest?.('.agent-chat__input') || null;
  const attachOptions = input => [...(input?.querySelectorAll('.agent-chat__attach-menu-popover .agent-chat__attach-menu-option') || [])];
  const available = input => ROWS.map(row => ({row, node: row.find(input)})).filter(entry => entry.node);

  function close(restoreFocus = false) {
    if (!menu) return;
    window.clearInterval(timer); timer = 0;
    menu.remove(); menu = null; signature = '';
    anchor?.setAttribute('aria-expanded', 'false');
    if (restoreFocus) anchor?.focus?.({preventScroll: true});
    anchor = null;
  }
  function place() {
    if (!menu || !anchor) return;
    if (!anchor.isConnected) { close(); return; }
    const rect = anchor.getBoundingClientRect();
    const view = window.visualViewport;
    const viewLeft = view?.offsetLeft || 0, viewTop = view?.offsetTop || 0;
    const viewWidth = view?.width || window.innerWidth, viewHeight = view?.height || window.innerHeight;
    const margin = 8, gap = 8;
    menu.style.top = viewTop + margin + 'px'; menu.style.bottom = 'auto';
    const width = menu.offsetWidth, desired = menu.offsetHeight;
    menu.style.left = Math.round(Math.max(viewLeft + margin, Math.min(rect.left, viewLeft + viewWidth - width - margin))) + 'px';
    // Prefer the side with room for the whole menu; otherwise use the larger
    // side and scroll inside it. Never force a 160px menu into a smaller gap.
    const above = Math.max(0, rect.top - viewTop - gap - margin);
    const below = Math.max(0, viewTop + viewHeight - rect.bottom - gap - margin);
    const down = desired > above && below > above;
    const available = Math.max(0, down ? below : above);
    menu.dataset.side = down ? 'down' : 'up';
    menu.style.maxHeight = Math.floor(available) + 'px';
    // Taller than this side but still fits the viewport: keep every row, clamp y instead.
    const fits = desired <= viewHeight - margin * 2; if (fits) menu.style.maxHeight = Math.floor(desired) + 'px';
    const height = Math.min(menu.offsetHeight, fits ? desired : available);
    const y = down ? rect.bottom + gap : rect.top - gap - height;
    menu.style.top = Math.round(Math.max(viewTop + margin, Math.min(y, viewTop + viewHeight - height - margin))) + 'px';
  }
  function rowButton({icon, name, hint, state, more, disabled}, onClick) {
    const row = document.createElement('div');
    row.className = 'pinkie-tray__row';
    const main = document.createElement('button');
    main.type = 'button'; main.className = 'pinkie-tray__item'; main.disabled = Boolean(disabled);
    main.setAttribute('role', state?.kind === 'switch' ? 'menuitemcheckbox' : 'menuitem');
    if (state?.kind === 'switch') main.setAttribute('aria-checked', String(state.on));
    const glyph = document.createElement('span'); glyph.className = 'pinkie-tray__icon';
    if (typeof icon === 'string') glyph.innerHTML = icon; else if (icon) glyph.append(icon);
    const body = document.createElement('span'); body.className = 'pinkie-tray__body';
    const title = document.createElement('span'); title.className = 'pinkie-tray__name'; title.textContent = name;
    body.append(title);
    if (hint) { const sub = document.createElement('span'); sub.className = 'pinkie-tray__hint'; sub.textContent = hint; body.append(sub); }
    main.append(glyph, body);
    if (state?.kind === 'switch') { const knob = document.createElement('span'); knob.className = 'pinkie-tray__switch'; knob.setAttribute('aria-hidden', 'true'); main.append(knob); }
    if (state?.kind === 'value') { const value = document.createElement('span'); value.className = 'pinkie-tray__value'; value.textContent = state.value + ' ›'; main.append(value); }
    main.addEventListener('click', onClick);
    row.append(main);
    for (const item of Array.isArray(more) ? more : more ? [more] : []) {
      const extra = document.createElement('button');
      extra.type = 'button'; extra.className = item.signed ? 'pinkie-tray__more pk-web-signed' : 'pinkie-tray__more'; extra.title = item.title; extra.setAttribute('aria-label', item.title);
      if (item.signed) { extra.dataset.signedIn = '1'; extra.innerHTML = '<svg class="pk-web-auth-svg" viewBox="0 0 14 14" aria-hidden="true"><circle class="pk-web-auth-ring" cx="7" cy="7" r="5.3"/><path class="pk-web-auth-check" d="M4.3 7.1l1.8 1.8 3.6-3.7"/></svg>' + item.label; } else extra.textContent = item.label;
      extra.addEventListener('click', item.onClick);
      row.append(extra);
    }
    return row;
  }
  function render() {
    if (!menu || !anchor) return;
    const input = inputOf(anchor);
    if (!input) { close(); return; }
    const options = attachOptions(input), rows = available(input).map(entry => ({...entry, state: entry.row.state(entry.node)}));
    // 只在内容真的变了时重画，开着菜单的这段时间里焦点和悬停不会被打断。
    const next = JSON.stringify([options.map(text), rows.map(entry => [entry.row.key, entry.state, entry.node.disabled === true, entry.node.dataset?.webSignedIn || ''])]);
    if (next === signature) return;
    const focused = menu.contains(document.activeElement) ? document.activeElement.closest('.pinkie-tray__row')?.dataset.key : '';
    signature = next;
    const parts = [];
    const group = (name, children) => {
      if (!children.length) return;
      const section = document.createElement('div'); section.className = 'pinkie-tray__group'; section.setAttribute('role', 'group');
      const title = document.createElement('div'); title.className = 'pinkie-tray__title'; title.textContent = GROUP_TITLE[name];
      section.setAttribute('aria-label', GROUP_TITLE[name]);
      if (name === 'attach') { const tiles = document.createElement('div'); tiles.className = 'pinkie-tray__tiles'; tiles.append(...children); section.append(title, tiles); }
      else section.append(title, ...children);
      parts.push(section);
    };
    group('attach', options.map((option, index) => {
      const icon = option.querySelector('svg')?.cloneNode(true);
      icon?.setAttribute('aria-hidden', 'true');
      const row = rowButton({icon: icon || ICON.file, name: ATTACH_LABEL[text(option).toLowerCase()] || text(option) || '添加文件'}, () => { close(); option.click(); });
      row.dataset.key = 'attach-' + index;
      return row;
    }));
    for (const name of ['session', 'window']) {
      group(name, rows.filter(entry => entry.row.group === name).map(({row, node, state}) => {
        const why = node.disabled === true ? node.dataset.pinkieTooltip || node.getAttribute('aria-label') || '' : '';
        const item = rowButton({
          // 停用时不显示开关或「默认 ›」：那是没读到时的占位，不是这个会话真的设置。
          icon: row.icon, name: row.name, hint: why || row.hint, state: why ? null : state, disabled: node.disabled === true,
          more: row.more && (Array.isArray(row.more) ? row.more : [row.more]).map(item => ({label: typeof item.label === 'function' ? item.label(node) : item.label, title: typeof item.title === 'function' ? item.title(node) : item.title, signed: typeof item.signed === 'function' ? item.signed(node) : false, onClick: () => { close(); item.run(node); }})),
        }, ({currentTarget}) => {
          if (row.closes) { close(); node.click(); return; }
          currentTarget.focus({preventScroll: true});
          const previous = forwarded;
          forwarded = node;
          try { node.click(); } finally { forwarded = previous; }
        });
        item.dataset.key = row.key;
        return item;
      }));
    }
    menu.replaceChildren(...parts);
    if (focused) menu.querySelector(`.pinkie-tray__row[data-key="${focused}"] .pinkie-tray__item`)?.focus?.({preventScroll: true});
    place();
  }
  function open(button, viaKeyboard) {
    close();
    anchor = button;
    menu = document.createElement('div');
    menu.className = 'pinkie-tray';
    menu.setAttribute('role', 'menu'); menu.setAttribute('aria-label', '工具箱');
    document.body.append(menu);
    button.setAttribute('aria-expanded', 'true');
    render();
    if (!menu.querySelector('.pinkie-tray__item')) { close(); return; }
    timer = window.setInterval(render, 250);
    if (viaKeyboard) menu.querySelector('.pinkie-tray__item:not(:disabled)')?.focus?.({preventScroll: true});
  }
  function trayButton() {
    const button = document.createElement('button');
    button.type = 'button'; button.className = 'pinkie-tray-btn';
    button.setAttribute('aria-haspopup', 'menu'); button.setAttribute('aria-expanded', 'false');
    button.setAttribute('aria-label', '工具箱：附件、联网、回答风格、深度研究等');
    button.dataset.pinkieTooltip = '工具箱';
    button.innerHTML = ICON.tray + '<span>工具</span>';
    button.addEventListener('click', event => {
      event.preventDefault(); event.stopPropagation();
      if (menu && anchor === button) close(); else open(button, event.detail === 0);
    });
    return button;
  }
  function mount() {
    let mounted = false;
    for (const actions of document.querySelectorAll('.agent-chat__input .agent-chat__composer-actions')) {
      if (!actions.querySelector(':scope > .pinkie-tray-btn')) actions.prepend(trayButton());
      mounted = true;
    }
    // 标在根节点上：样式据此收起通用按钮。没有输入框的页面不标。
    // 根节点属性一改整页都要重算样式，没变就不动。
    const current = root.getAttribute('data-pinkie-tray');
    if (mounted && current !== '1') root.setAttribute('data-pinkie-tray', '1'); else if (!mounted && current !== null) root.removeAttribute('data-pinkie-tray');
    if (menu && !anchor?.isConnected) close();
  }

  for (const type of ['pointerdown', 'focusin']) document.addEventListener(type, ({target}) => {
    if (menu && !menu.contains(target) && !anchor?.contains(target)) close();
  }, true);
  document.addEventListener('keydown', event => {
    if (!menu || event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(true); return; }
    if (event.key === 'Tab') {
      // 菜单挂在 body 末尾；离开首尾时从工具按钮接续浏览器原本的 Tab 顺序。
      const buttons = [...menu.querySelectorAll('button:enabled')];
      if (event.target === buttons.at(event.shiftKey ? 0 : -1)) close(true);
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const items = [...menu.querySelectorAll('.pinkie-tray__item:not(:disabled)')];
    if (!items.length) return;
    event.preventDefault();
    const index = items.indexOf(document.activeElement?.closest?.('.pinkie-tray__row')?.querySelector('.pinkie-tray__item')), down = event.key === 'ArrowDown';
    items[index < 0 ? (down ? 0 : items.length - 1) : (index + (down ? 1 : -1) + items.length) % items.length]?.focus?.({preventScroll: true});
  }, true);
  window.addEventListener('resize', place);
  window.visualViewport?.addEventListener('resize', place, {passive: true});
  window.visualViewport?.addEventListener('scroll', place, {passive: true});
  document.addEventListener('scroll', event => { if (menu?.contains(event.target)) return; place(); }, {capture: true, passive: true});
  window.addEventListener('laolao:modechange', () => { close(); mount(); });
  window.addEventListener('pinkie:session-selected', () => close());
  window.addEventListener('pinkie:composer-chips', mount);
  window.Pinkie?.domWatch?.poll(mount, 1000);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount, {once: true}); else mount();

  window.__pinkieComposerTray = {mount, close, forwards: node => forwarded === node, rows: input => available(input).map(entry => ({key: entry.row.key, ...entry.row.state(entry.node)}))};
})();
