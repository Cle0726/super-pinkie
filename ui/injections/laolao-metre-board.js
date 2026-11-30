/* laolao-metre-board —— Metre 总控台的页面骨架（PLAN 2.12、6.2 第 9 区；批 5 的前半）
 *
 * 这份文件只做「页面长什么样」；数据由 laolao-metre-board-data.js（批 5）接，接上后整块换掉。
 * 没接上之前，或者还没拿到数据时，每个区块显示「正在读取…」；不再用版式示例充数（K8-4，METRE-BOARD-SPEC.md 第四节）。
 * 摆放（11-15 用户：「不喜欢全屏，看不到 Metre 的流式输出」）：停在窗口右边，对话区让出这块宽度；
 * 左边沿可拖宽度（记在本机），内容区放不下「对话 520 + 面板 400」时退成浮层。
 *
 * 给做批 5 后端的人：
 *   - 接口按 PLAN 2.12：只读的 `pinkie.metre.board`，一次返回九个区块的数据；项目记忆区读已有的 `pinkie.metre.memory`。
 *   - 每个区块是 `[data-metre-slot="<名字>"]`，名字见下面 SLOTS 的 id。
 *   - 接好一个区块就调 `window.__pinkieMetreBoard.fill('<名字>', 节点)`：占位图和「待接入」标签会拿掉，换成你的节点。
 *     `window.__pinkieMetreBoard.reset('<名字>')` 退回占位。
 *   - 总览条四个数字：`setStat('state' | 'elapsed' | 'running' | 'returned', '文字')`；running 传 `'3/24'`，会排成拍号那样上下两个数。
 *   - 「全部停下」「暂停派发」现在是禁用的，接上批 1 的接口后调 `enableActions({stop, pause})`。
 *   - 刷新节奏按 2.12：靠 `pinkie:gateway-event` 触发，每秒最多一次，没有事件不轮询。这里没有任何定时器和请求。
 *
 * 入口：侧栏「总控台」、首页输入框下面的三张卡片、`window.__pinkieMetreBoard.open(区块名)`。只在 Metre 模式出现。 */
(() => {
  'use strict';
  if (window.__pinkieMetreBoard) return;

  const root = document.documentElement;
  const isMetre = () => root.getAttribute('data-laolao-mode') === 'metre';

  // ---------- 首页三张卡小图用的抽象图形（装饰性图形，和具体数字无关，不属于总谱九块） ----------
  const svg = (w, h, body, cls = '') => `<svg class="pk-mb-svg ${cls}" viewBox="0 0 ${w} ${h}" role="img" aria-label="示意图" preserveAspectRatio="xMidYMid meet">${body}</svg>`;
  // 首页三张卡片上的小图：抽象的图形，没有字和数字。
  const MINI = {
    sessions: () => {
      const lanes = [[[0, 70, 'v2'], [78, 34, 'v2']], [[18, 46, 'v2'], [72, 86, 'v1']], [[34, 40, 'v2'], [80, 22, 'v4'], [108, 50, 'v1']], [[150, 44, 'q']]];
      let out = '';
      for (let x = 40; x <= 220; x += 45) out += `<path class="grid" d="M${x} 4v72"/>`;
      lanes.forEach((blocks, i) => { for (const [x, w, c] of blocks) out += `<rect class="${c}" x="${16 + x}" y="${10 + i * 17}" width="${w}" height="9" rx="3"/>`; });
      return svg(240, 80, out + `<path class="now" d="M178 2v76"/>`);
    },
    memory: () => svg(240, 80, [[150, 'v1'], [112, 'v2'], [86, 'v3'], [50, 'v4']].map(([w, c], i) => `<rect class="track" x="52" y="${12 + i * 16}" width="172" height="8" rx="4"/><rect class="${c}" x="52" y="${12 + i * 16}" width="${w}" height="8" rx="4"/><rect class="q" x="16" y="${12 + i * 16}" width="26" height="8" rx="4"/>`).join('')),
    runtime: () => {
      const C = 2 * Math.PI * 24;
      return svg(240, 80, `<circle class="ring" cx="48" cy="40" r="24"/><circle class="ring-a" cx="48" cy="40" r="24" stroke-dasharray="${(C * 0.38).toFixed(1)} ${C.toFixed(1)}" transform="rotate(-90 48 40)"/>`
        + `<path class="grid" d="M100 20h124M100 40h124M100 60h124"/><path class="spark" d="M100 50l12-8 12 6 12-20 12 12 12-16 12 8 12-18 12 12 12-6 4 2"/><circle class="dot" cx="224" cy="32" r="3"/>`);
    },
  };

  // ---------- 区块 ----------
  const ICON = {
    plan: 'M5 5.5h1.5M5 10h1.5M5 14.5h1.5M9 5.5h6M9 10h6M9 14.5h6',
    sessions: 'M10 3.5v4M10 7.5H5.5v3.5M10 7.5h4.5v3.5M3.5 11h4v4.5h-4zM12.5 11h4v4.5h-4z',
    timeline: 'M10 5.5v4.5l3 2M16.5 10a6.5 6.5 0 1 1-13 0 6.5 6.5 0 0 1 13 0z',
    changes: 'M6 3.5h5.5L15 7v9.5H6zM11 3.5V7h4M8.5 11h4M10.5 9v4',
    pending: 'M3.5 11.5l2-7h9l2 7v4h-13zM3.5 11.5h3.5l1 2h4l1-2h3.5',
    runtime: 'M3 10h3l2-5 3.5 10 2-5H17',
    raw: 'M7 6.5L3.5 10 7 13.5M13 6.5l3.5 3.5-3.5 3.5M11 5l-2 10',
    memory: 'M10 3.5l6 6.5-6 6.5L4 10z',
    board: 'M3.5 4.5h13v11h-13zM3.5 8.5h13M8.5 8.5v7',
    all: 'M3.5 5h13M3.5 10h13M3.5 15h13M6 3.5v3M11 8.5v3M8 13.5v3',
  };
  const icon = (name) => `<svg class="pk-mb-ic" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${ICON[name]}"/></svg>`;
  const SLOTS = [
    {id: 'plan', en: 'Programme', title: '节目单', note: '这件事拆成的几支曲子（步骤），奏到哪一支、哪一支卡住。', source: 'pinkie.metre.board → plan'},
    {id: 'sessions', en: 'Parts', title: '声部', wide: true, note: '一个声部一行：谁在奏（角色与模型）、奏到哪、奏了多久、用量；可以打开、停止、递一句话。', source: 'pinkie.metre.board → sessions'},
    {id: 'pending', en: 'Cues', title: '等你', note: '等你回答的问题和等你点的确认。有内容时标题上出数字。', source: 'pinkie.metre.board → pending'},
    {id: 'timeline', en: 'Bars', title: '小节', note: '分谱、交回、打回、验收、出错、收住，一小节一行，新的在上。', source: 'pinkie.metre.board → timeline'},
    {id: 'changes', en: 'Revisions', title: '改谱', note: '各声部动过的文件，按声部分组，点开在工作台里看。', source: 'pinkie.metre.board → changes'},
    {id: 'runtime', en: 'Tuning', title: '调音', note: '网关连接、在用模型的健康状态、角色卡检查、最近的上游错误、上下文和累计用量。', source: 'pinkie.metre.board → runtime'},
    {id: 'memory', en: 'Repertoire', title: '项目记忆', wide: true, note: '当前文件夹记住了什么：按类别分组，可钉住、编辑、删除、搜索；下面列出项目自己的规矩文件，点开在工作台里改。', source: 'pinkie.metre.board → raw, pinkie.metre.memory + pinkie.fs.stat'},
    {id: 'raw', en: 'Log', title: '排练记录', note: '后台事件流水，排查问题用，默认收起。', source: 'pinkie.metre.board → raw'},
    {id: 'all', en: 'Ensemble', title: '全部会话', wide: true, note: '所有模式里在跑的会话（S6）：等你的在上，一行一个，点一行跳过去。由 laolao-session-board.js 填。', source: 'window.Pinkie.sessionBoard（sessions.list + 事件）'},
  ];
  const STATS = [
    {id: 'state', label: '此刻', hint: '在奏 · 等你 · 已收'},
    {id: 'elapsed', label: '奏了多久', hint: '从第一拍算起'},
    {id: 'running', label: '在奏 / 上限', hint: '同时在奏的声部'},
    {id: 'returned', label: '交回 · 出错', hint: '验收过的和出错的'},
  ];

  const h = (tag, cls, html) => { const node = document.createElement(tag); if (cls) node.className = cls; if (html != null) node.innerHTML = html; return node; };
  let page = null, lastFocus = null, leaveTimer = 0;
  const reduced = () => document.documentElement.hasAttribute('data-pinkie-reduce-motion') || Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);

  // 还没接上数据层、或者数据层还没读到数据时的占位：只说「正在读取…」，不再拿版式示例充数（K8-4）。
  function placeholder(slot) {
    const body = h('div', 'pk-metre-board__body is-placeholder');
    body.append(h('div', 'pk-mb-empty', '正在读取…'), h('p', 'pk-metre-board__note', slot.note));
    return body;
  }
  function build() {
    page = h('section', 'pk-metre-board');
    page.id = 'pk-metre-board';
    page.setAttribute('role', 'region');
    page.setAttribute('aria-label', '总谱');
    page.hidden = true;
    page.tabIndex = -1;

    const head = h('header', 'pk-metre-board__head');
    // 标题前是 Metre 的标志（laolao-metre-brand.js，先于本文件加载）；没有就退回拍号记号。
    const logo = window.__pinkieMetreBrand?.mark({title: ''}) || `<svg class="pk-metre-board__beat" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" aria-hidden="true"><path d="M4 3.5v13M8.5 8v8.5M12.5 8v8.5M16.5 8v8.5"/></svg>`;
    const title = h('div', 'pk-metre-board__title', `<h2><span class="pk-metre-board__beat">${logo}</span>总谱</h2><p>一件事的全部声部：节目单奏到哪、谁在奏、等你的、改了哪些谱。</p>`);
    const actions = h('div', 'pk-metre-board__actions');
    for (const [id, text] of [['pause', '暂停分谱'], ['stop', '全体收住']]) {
      const btn = h('button', `pk-metre-board__btn pk-metre-board__btn--${id}`, text);
      btn.type = 'button'; btn.disabled = true; btn.dataset.metreAction = id;
      actions.append(btn);
    }
    const close = h('button', 'pk-metre-board__close', `<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><path d="M5 5l10 10M15 5L5 15"/></svg>`);
    close.type = 'button'; close.setAttribute('aria-label', '收起总谱');
    close.addEventListener('click', () => api.close());
    actions.append(close);
    head.append(title, actions);

    const stats = h('div', 'pk-metre-board__stats');
    stats.dataset.metreSlot = 'overview';
    for (const stat of STATS) {
      // 「在跑 / 上限」写成拍号的样子：上下两个数。
      const value = stat.id === 'running'
        ? `<strong class="pk-metre-board__stat-value pk-metre-board__sig" data-metre-stat="running"><b>—</b><b>—</b></strong>`
        : `<strong class="pk-metre-board__stat-value" data-metre-stat="${stat.id}">—</strong>`;
      const tile = h('div', 'pk-metre-board__stat', `<span class="pk-metre-board__stat-label">${stat.label}</span>${value}<span class="pk-metre-board__stat-hint">${stat.hint}</span>`);
      stats.append(tile);
    }

    const grid = h('div', 'pk-metre-board__grid');
    for (const slot of SLOTS) {
      const card = h('article', 'pk-metre-board__card' + (slot.wide ? ' pk-metre-board__card--wide' : ''));
      card.dataset.metreSlot = slot.id;
      card.dataset.metreState = 'placeholder';
      card.id = 'pk-metre-board-' + slot.id;
      card.append(h('header', 'pk-metre-board__card-head', `${icon(slot.id)}<h3>${slot.title}</h3><span class="pk-metre-board__en" aria-hidden="true">${slot.en}</span>`));
      card.append(placeholder(slot));
      grid.append(card);
    }
    const scroll = h('div', 'pk-metre-board__scroll');
    scroll.append(stats, grid);
    // 左边沿的拖条：拖动改宽度，双击回到默认宽度；宽度记在本机。
    const grip = h('div', 'pk-metre-board__grip');
    grip.setAttribute('role', 'separator');
    grip.setAttribute('aria-orientation', 'vertical');
    grip.setAttribute('aria-label', '拖动调整总谱宽度');
    grip.title = '拖动调整宽度，双击恢复默认';
    grip.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || !page.classList.contains('is-docked')) return;
      event.preventDefault();
      grip.setPointerCapture(event.pointerId);
      page.classList.add('is-resizing');
      const move = (ev) => { savedWidth = Math.round(window.innerWidth - ev.clientX); place(); };
      const up = () => {
        grip.removeEventListener('pointermove', move);
        page.classList.remove('is-resizing');
        try { localStorage.setItem(WIDTH_KEY, String(savedWidth)); } catch { /* 存不了就只管这一次 */ }
      };
      grip.addEventListener('pointermove', move);
      grip.addEventListener('pointerup', up, {once: true});
      grip.addEventListener('pointercancel', up, {once: true});
    });
    grip.addEventListener('dblclick', () => { savedWidth = 0; try { localStorage.removeItem(WIDTH_KEY); } catch {} place(); });
    page.append(grip, head, scroll);
    document.body.append(page);
  }
  // 停在右边：对话区让出这块宽度，Metre 的流式输出照常看得见；左边沿可以拖宽拖窄。
  // 内容区太窄（放不下「对话至少 CHAT_MIN + 面板至少 PANEL_MIN」）时退成盖住内容区的浮层。
  const WIDTH_KEY = 'pk.metre.board.width';
  const PANEL_MIN = 400;
  const CHAT_MIN = 520;
  let savedWidth = 0;
  try { savedWidth = Number(localStorage.getItem(WIDTH_KEY)) || 0; } catch { /* 读不到就用默认宽度 */ }
  // 值没变就不写：总控台数据层监听这个属性，写一次就重读一次。
  const setMode = (value) => { if (root.getAttribute('data-metre-board') !== value) root.setAttribute('data-metre-board', value); };
  function place() {
    if (!page || page.hidden) return;
    // 侧栏收起后是浮在页面上的卡片（laolao-sidebar-autohide.js），呼出 / 滑回时不占位置：不能拿它的宽度来排总谱，
    // 不然侧栏一弹出来，总谱就跟着在停靠和浮层之间来回跳（11-16 用户：「左右两边在运行时都会乱弹」）。
    const floating = root.getAttribute('data-pinkie-sidebar-auto') === '1';
    const nav = floating ? null : document.querySelector('.shell-nav');
    const rect = nav?.getBoundingClientRect();
    const left = rect && rect.width > 40 && rect.right < window.innerWidth * 0.6 ? Math.round(rect.right) : 0;
    const room = window.innerWidth - left;
    if (room < PANEL_MIN + CHAT_MIN) {
      page.classList.remove('is-docked');
      page.classList.add('is-overlay');
      page.style.left = left + 'px';
      page.style.width = '';
      // 11-24 验收：浮层打开时输入框让位（laolao-metre-keys.css 把输入框、运行条、猫藏起来），
      // 浮层一直铺到最底下的后台带上面（--metre-bs-room 由 laolao-metre-backstage.js 写），每张卡都滚得到、点得到。
      // 以前停在输入框上沿以上，窄窗口里下面几张卡只露一半。
      page.style.bottom = 'var(--metre-bs-room, 0px)';
      setMode('overlay');
      root.style.removeProperty('--metre-board-w');
      return;
    }
    const preferred = savedWidth || Math.round(room * 0.42);
    const width = Math.max(PANEL_MIN, Math.min(preferred, room - CHAT_MIN, 900));
    page.classList.remove('is-overlay');
    page.classList.add('is-docked');
    page.style.left = 'auto';
    page.style.bottom = '';
    page.style.width = width + 'px';
    setMode('dock');
    root.style.setProperty('--metre-board-w', width + 'px');
  }
  const card = (id) => page?.querySelector(`.pk-metre-board__card[data-metre-slot="${id}"]`);

  const api = {
    slots: SLOTS.map((slot) => slot.id),
    get isOpen() { return Boolean(page && !page.hidden && !page.classList.contains('is-leaving')); },
    open(section) {
      if (!isMetre()) return false;
      if (!page) build();
      if (page.hidden) lastFocus = document.activeElement;
      clearTimeout(leaveTimer); page.classList.remove('is-leaving'); page.hidden = false;
      place(); window.dispatchEvent(new Event('pinkie:metre-board-open'));
      const target = section && card(section);
      const scroll = page.querySelector('.pk-metre-board__scroll');
      if (target) { scroll.scrollTop = Math.max(0, target.offsetTop - scroll.offsetTop - 12); target.classList.add('is-target'); setTimeout(() => target.classList.remove('is-target'), 1600); }
      else scroll.scrollTop = 0;
      // 停靠时不抢输入框的焦点：用户可能正在打字或看流式输出。浮层时才把焦点给面板。
      if (page.classList.contains('is-overlay')) page.focus({preventScroll: true});
      return true;
    },
    // 11-23：关的时候先滑出去（skin 里 .is-leaving 的动画，300ms），滑完才藏起来、对话区才收回让出的宽度；减少动效时直接关
    close() {
      if (!page || page.hidden || page.classList.contains('is-leaving')) return;
      const hadFocus = page.contains(document.activeElement);
      const done = () => { clearTimeout(leaveTimer); page.classList.remove('is-leaving'); page.hidden = true; root.removeAttribute('data-metre-board'); root.style.removeProperty('--metre-board-w'); window.dispatchEvent(new Event('pinkie:metre-board-closed')); };
      if (reduced()) done(); else { page.classList.add('is-leaving'); leaveTimer = setTimeout(done, 300); }
      if (hadFocus) lastFocus?.focus?.({preventScroll: true});
    },
    toggle(section) { return api.isOpen ? (api.close(), false) : api.open(section); },
    // 重画时保住读到的位置（11-19 用户：「总谱页面乱跳」）。数据层每秒最多刷一次，把数字和各块整块换掉：
    // WebKit 没有滚动锚定，换掉滚动区里的内容会把滚动区打回顶上，上面的块变高变矮也会把正在看的往下推、往上拽。
    // 换之前记下视口顶上那一块和它离视口顶的距离，换完把它摆回原处；人在滚动区顶上时不动。
    keepPlace(fn) {
      const scroll = page?.querySelector('.pk-metre-board__scroll');
      if (!scroll || page.hidden || scroll.scrollTop <= 0) return fn();
      const top = scroll.scrollTop;
      const blocks = [...scroll.children].flatMap((node) => node.classList.contains('pk-metre-board__grid') ? [...node.children] : [node]);
      const anchor = blocks.find((node) => node.offsetTop + node.offsetHeight > top + scroll.offsetTop);
      const gap = anchor ? anchor.offsetTop - top : 0;
      try { return fn(); } finally {
        const want = anchor?.isConnected ? anchor.offsetTop - gap : top;
        if (Math.abs(scroll.scrollTop - want) >= 1) scroll.scrollTop = want;
      }
    },
    fill(id, node) {
      if (!page) build();
      const host = card(id);
      if (!host || !node) return false;
      const body = h('div', 'pk-metre-board__body');
      body.append(node);
      host.querySelector('.pk-metre-board__body').replaceWith(body);
      host.dataset.metreState = 'live';
      return true;
    },
    reset(id) {
      const host = card(id);
      const slot = SLOTS.find((item) => item.id === id);
      if (!host || !slot) return false;
      host.querySelector('.pk-metre-board__body').replaceWith(placeholder(slot));
      host.dataset.metreState = 'placeholder';
      return true;
    },
    setStat(id, text) {
      if (!page) build();
      const node = page.querySelector(`[data-metre-stat="${id}"]`);
      const value = text == null || text === '' ? '—' : String(text);
      if (node && id === 'running') {
        // 'n/上限'：拆成上下两个数
        const [top, bottom = '—'] = value.split('/').map((part) => part.trim());
        node.replaceChildren(...[top || '—', bottom || '—'].map((part) => { const b = document.createElement('b'); b.textContent = part; return b; }));
      } else if (node) node.textContent = value;
      return Boolean(node);
    },
    enableActions(handlers = {}) {
      if (!page) build();
      for (const btn of page.querySelectorAll('[data-metre-action]')) {
        const fn = handlers[btn.dataset.metreAction];
        btn.disabled = typeof fn !== 'function';
        btn.onclick = btn.disabled ? null : () => fn(btn);
        btn.removeAttribute('title');
      }
    },
  };

  // ---------- 入口：侧栏一行、首页三张卡片 ----------
  function sidebarEntry() {
    const controls = document.querySelector('aside.sidebar .laolao-session-controls');
    if (!controls || controls.querySelector('.pk-metre-nav--board')) return;
    const btn = h('button', 'pinkie-sidebar-entry pk-metre-nav pk-metre-nav--board', '<span>总谱</span>');
    btn.type = 'button';
    btn.addEventListener('click', () => api.toggle());
    controls.append(btn);
  }
  const HOME_CARDS = [
    {slot: '', art: 'sessions', title: '总谱', text: '节目单、声部、小节'},
    {slot: 'memory', art: 'memory', title: '项目记忆', text: '这个文件夹记住了什么'},
    {slot: 'runtime', art: 'runtime', title: '调音', text: '连接、模型、用量'},
  ];
  function homeCards() {
    const recent = document.querySelector('.laolao-startup-home__recent');
    const home = document.querySelector('.laolao-startup-home');
    const anchor = recent || home;
    if (!anchor || !root.hasAttribute('data-laolao-startup-home')) return;
    const parent = recent ? recent.parentElement : home;
    let row = parent.querySelector(':scope > .pk-metre-quick');
    if (!row) {
      row = h('div', 'pk-metre-quick');
      const label = h('h3', 'pk-metre-quick__label', '<span>谱架</span>');
      const all = h('button', 'pk-metre-quick__all', '打开总谱');
      all.type = 'button';
      all.addEventListener('click', () => api.open());
      label.append(all);
      row.append(label);
      const list = h('div', 'pk-metre-quick__list');
      for (const item of HOME_CARDS) {
        const btn = h('button', 'pk-metre-quick__card', `<span class="pk-metre-quick__art">${MINI[item.art]()}</span><span class="pk-metre-quick__title">${item.title}</span><span class="pk-metre-quick__text">${item.text}</span>`);
        btn.type = 'button';
        btn.addEventListener('click', () => api.open(item.slot));
        list.append(btn);
      }
      row.append(list);
      // 首页排好以后让状态条（猫）重新量一次输入框的位置：它只在窗口或输入框变大小时才量，引导语出现把输入框往下推不算。
      setTimeout(() => window.dispatchEvent(new Event('resize')), 400);
    }
    if (recent) { if (row.nextElementSibling !== recent) parent.insertBefore(row, recent); }
    else if (row.parentElement !== parent) parent.append(row);
  }
  let queued = false;
  function sync() {
    queued = false;
    if (!isMetre()) { if (api.isOpen) api.close(); return; }
    sidebarEntry();
    homeCards();
    place();
  }
  const queue = () => { if (!queued) { queued = true; setTimeout(sync, 120); } };

  function start() {
    // 侧栏的入口区每次重画都会清空；首页是整块换掉的。只看这两处所在的外壳，不看聊天区。
    const shell = document.querySelector('.shell') || document.body;
    window.Pinkie?.domWatch?.createObserver((records) => {
      if (!isMetre()) return;
      if (records.some((r) => !(r.target instanceof Element) || !r.target.closest('.chat-thread, .pk-metre-board, .pk-metre-quick'))) queue();
    })?.watch(shell, {childList: true});
    new MutationObserver(queue).observe(root, {attributes: true, attributeFilter: ['data-laolao-mode', 'data-laolao-startup-home']});
    window.addEventListener('resize', queue);
    // Esc 只在焦点在面板里、或面板是浮层时关：停靠时 Esc 留给对话（比如停止生成）。
    document.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape' || !api.isOpen) return;
      if (!page.classList.contains('is-overlay') && !page.contains(document.activeElement)) return;
      event.stopPropagation(); api.close();
    }, true);
    // 浮层时点了侧栏里别的东西（开会话、新会话）就回到对话；停靠时面板留着，跟着切过去的会话走。
    document.addEventListener('click', (event) => {
      if (!api.isOpen || !page.classList.contains('is-overlay')) return;
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest('aside.sidebar') && !target.closest('.pk-metre-nav--board, .laolao-mode-switcher, .laolao-mode-menu')) api.close();
    }, true);
    sync();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, {once: true});
  else start();

  window.__pinkieMetreBoard = api;
})();
