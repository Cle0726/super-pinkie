/* laolao-metre-skin —— Metre 停用碧琪纯装饰样式表（link.disabled），保留布局与运行时可视化并由 laolao-metre-skin.css 改素净；同步加载，首帧不闪粉。 */
(() => {
  'use strict';
  if (window.__pinkieMetreSkin) return;
  const DECOR = /\/laolao-(?:redesign|divider|night|companion|splash|mode-transition-fx|mode-menu-fx|learning-[a-z-]+|study-desk[a-z-]*|desk-[a-z-]+|game-[a-z-]+)\.css(?:\?|$)/;
  const root = document.documentElement;
  const isMetre = () => root.getAttribute('data-laolao-mode') === 'metre';
  let applied = null;
  function apply() {
    const on = isMetre();
    for (const link of document.querySelectorAll('link[rel~="stylesheet"]')) {
      if (!DECOR.test(link.getAttribute('href') || '')) continue;
      if (on && link.dataset.metreKeep === '1') continue;
      if (on && !link.disabled) { link.dataset.metreOff = '1'; link.disabled = true; }
      else if (!on && link.dataset.metreOff === '1') { link.disabled = false; delete link.dataset.metreOff; }
    }
    applied = on;
  }
  new MutationObserver(() => { if (isMetre() !== applied) apply(); })
    .observe(root, {attributes: true, attributeFilter: ['data-laolao-mode']});
  // 只看 <head> 拦截后加载的 defer 样式表。
  new MutationObserver((records) => {
    if (!isMetre()) return;
    if (records.some((r) => [...r.addedNodes].some((n) => n.tagName === 'LINK'))) apply();
  }).observe(document.head || root, {childList: true});
  apply();
  window.addEventListener('laolao:modechange', apply);
  // 离开 Metre 时先放开过场样式表，防止切换首帧露底。
  const TRANSITION_FX = /\/laolao-mode-transition-fx\.css(?:\?|$)/;
  window.addEventListener('laolao:mode-transition-start', (event) => {
    if (!isMetre() || event.detail?.mode === 'metre') return;
    for (const link of document.querySelectorAll('link[rel~="stylesheet"]')) {
      if (!TRANSITION_FX.test(link.getAttribute('href') || '')) continue;
      link.dataset.metreKeep = '1';
      if (link.dataset.metreOff === '1') { link.disabled = false; delete link.dataset.metreOff; }
    }
  });
  const releaseKeep = () => { for (const link of document.querySelectorAll('link[data-metre-keep]')) delete link.dataset.metreKeep; apply(); };
  window.addEventListener('laolao:mode-transition-finished', releaseKeep);
  window.addEventListener('laolao:modechange', () => { if (!isMetre()) releaseKeep(); });
  // 启动闪屏：首帧前按上次模式打上 data-laolao-splash-metre，不露碧琪闪屏。
  try {
    const url = new URL(location.href);
    const switching = url.searchParams.get('laolao-switch') === '1' || sessionStorage.getItem('laolao:skip-entry-splash') === '1';
    let handoff = null;
    try { handoff = JSON.parse(sessionStorage.getItem('laolao:mode-handoff') || 'null'); } catch {}
    const agent = /^agent:([a-z]+):/.exec(url.searchParams.get('session') || '')?.[1];
    const guess = (switching && handoff?.mode) || (agent ? (agent === 'main' ? 'chat' : agent) : localStorage.getItem('laolao:active-mode'));
    if (guess === 'metre') root.setAttribute('data-laolao-splash-metre', '');
  } catch {}

  /* ---------- 弹层的位置（11-16）：输入框那一带的弹层一律不许盖住输入框 ----------
   * 触发键在输入框下面那一排的（模型 / 强度、极致思考、上下文圈）：下面放得下就往下弹，放不下就弹到输入框上沿之上；
   * 触发键在输入框里面的（工具箱）：弹到输入框上沿之上，上面不够再往下。
   * 各自的脚本会反复写行内 top / left，所以这里只把量好的位置写进 CSS 变量，由 laolao-metre-skin.css 里
   * [data-metre-pop] 那条规则（!important）接管；离开 Metre 时把标记拿掉，其他模式的位置不变。 */
  const POPS = [
    {sel: '.laolao-deep-think-menu', trig: '.laolao-deep-think-btn', kind: 'row'},
    {sel: 'details.chat-controls__model[open] > .chat-controls__inline-select-menu--combined', trig: '.chat-composer-model-control', kind: 'row'},
    {sel: 'details.laolao-context-viewer[open] > .laolao-context-viewer__popover, body > .laolao-context-viewer__popover.is-floating', trig: '.laolao-context-viewer > summary', kind: 'row'},
    {sel: 'body > .pinkie-tray', trig: '.pinkie-tray-btn', kind: 'inside'},
  ];
  const GAP = 8, EDGE = 12;
  // A popup can grow after it opened (the model list switches to “全部” and loads 170+ rows).
  // Re-place it whenever its own size changes, or it keeps the old, shorter position and runs off-screen.
  const sizeWatch = typeof ResizeObserver === 'function' ? new ResizeObserver(() => queuePops()) : null;
  const sizeWatched = new WeakSet();
  function placeOne(el, trigEl, kind) {
    const box = document.querySelector('.agent-chat__composer-combobox')?.getBoundingClientRect();
    const trig = trigEl?.getBoundingClientRect();
    if (!box || !trig || !trig.width) return;
    el.setAttribute('data-metre-pop', kind);
    if (sizeWatch && !sizeWatched.has(el)) { sizeWatched.add(el); sizeWatch.observe(el); }
    el.style.setProperty('--mp-top', '0px'); el.style.setProperty('--mp-left', '0px'); el.style.setProperty('--mp-max', 'none');
    const zero = el.getBoundingClientRect();                      // top:0 left:0 时它落在视口哪里（包含块可能是带 transform 的祖先）
    const w = zero.width, h = zero.height;
    const rowBottom = Math.max(box.bottom, kind === 'row' ? trig.bottom : box.bottom + 46);
    const below = window.innerHeight - EDGE - (rowBottom + GAP), above = box.top - GAP - EDGE;
    let down = kind === 'row' ? (h <= below || (h > above && below >= above)) : !(h <= above || above >= below);
    const room = down ? below : above;
    const hh = Math.min(h, room);
    const top = down ? rowBottom + GAP : box.top - GAP - hh;
    let left = trig.left + trig.width / 2 > box.left + box.width / 2 ? trig.right - w : trig.left;
    left = Math.max(EDGE, Math.min(left, window.innerWidth - EDGE - w));
    el.style.setProperty('--mp-top', Math.round(top - zero.top) + 'px');
    el.style.setProperty('--mp-left', Math.round(left - zero.left) + 'px');
    el.style.setProperty('--mp-max', h > room ? Math.floor(room) + 'px' : 'none');
    el.setAttribute('data-metre-pop-dir', down ? 'down' : 'up');
  }
  function placePops() {
    if (!isMetre()) { document.querySelectorAll('[data-metre-pop]').forEach((el) => { el.removeAttribute('data-metre-pop'); el.removeAttribute('data-metre-pop-dir'); }); return; }
    // 上游自带的英文读屏名（别改上游文件，在这里换成中文）
    for (const b of document.querySelectorAll('.callout__dismiss[aria-label="Dismiss error"]')) b.setAttribute('aria-label', '关闭');
    for (const {sel, trig, kind} of POPS) for (const el of document.querySelectorAll(sel)) {
      if (el.hidden || !el.getClientRects().length) continue;
      placeOne(el, document.querySelector(trig), kind);
    }
  }
  let popQueued = false;
  const queuePops = () => { if (popQueued) return; popQueued = true; requestAnimationFrame(() => { popQueued = false; placePops(); setTimeout(placePops, 140); }); };
  const bootPops = () => {
    new MutationObserver(queuePops).observe(document.body, {childList: true});
    const chat = () => document.querySelector('section.card.chat');
    let watched = null;
    const watchChat = () => { const c = chat(); if (c && c !== watched) { watched = c; new MutationObserver(queuePops).observe(c, {childList: true}); } };
    watchChat(); document.addEventListener('click', watchChat, true);
    document.addEventListener('toggle', queuePops, true);
    document.addEventListener('click', queuePops, true);
    document.addEventListener('keyup', queuePops, true);
    window.addEventListener('resize', queuePops);
  };
  if (document.body) bootPops(); else document.addEventListener('DOMContentLoaded', bootPops, {once: true});
  window.addEventListener('laolao:modechange', queuePops);
  /* 思考强度 = 速度记号（11-16）：按档位写 data-metre-tempo/meta 与节拍周期 --metre-tempo-period；切换时播短促钴蓝扫线。 */
  const TEMPO = {off: ['Prestissimo', 208], minimal: ['Presto', 184], low: ['Allegro', 132], medium: ['Moderato', 108], high: ['Andante', 88],
    xhigh: ['Adagio', 66], adaptive: ['Rubato', 0], max: ['Lento', 52], ultra: ['Grave', 40]};
  const LEVEL_OF = {'关闭': 'off', off: 'off', minimal: 'minimal', low: 'low', medium: 'medium', high: 'high', xhigh: 'xhigh', adaptive: 'adaptive', max: 'max', ultra: 'ultra'};
  function tempoOf(text) {
    const level = LEVEL_OF[String(text || '').trim().toLowerCase()] || LEVEL_OF[String(text || '').trim()];
    return level ? {level, name: TEMPO[level][0], bpm: TEMPO[level][1]} : null;
  }
  const tempoPeriod = (t) => (!t || t.level === 'off' ? '0s' : t.bpm ? Math.max(0.75, Math.min(2.6, (60 / t.bpm) * 2)).toFixed(2) + 's' : '1.90s');
  const tempoWatched = new WeakSet(), cueTimers = new WeakMap();
  function pulseCue(node, attr, ms) {
    if (!node || !isMetre()) return;
    node.removeAttribute(attr); void node.offsetWidth; node.setAttribute(attr, '1');
    clearTimeout(cueTimers.get(node));
    cueTimers.set(node, setTimeout(() => { node.removeAttribute(attr); cueTimers.delete(node); }, ms));
  }
  function syncTempo(el) {
    const t = tempoOf(el.textContent), host = el.closest?.('.pinkie-effort-trigger') || el.closest?.('.chat-controls__reasoning-panel');
    if (!t) { el.removeAttribute('data-metre-tempo'); host?.style?.removeProperty('--metre-tempo-period'); host?.removeAttribute?.('data-metre-tempo-level'); return; }
    const prev = el.getAttribute('data-metre-tempo'), meta = `${t.bpm ? '♩ = ' + t.bpm : '♩ ≈'} · ${el.textContent.trim()}`;
    if (prev !== t.name) el.setAttribute('data-metre-tempo', t.name);
    if (el.getAttribute('data-metre-meta') !== meta) el.setAttribute('data-metre-meta', meta);
    if (host) {
      const period = tempoPeriod(t);
      if (host.style.getPropertyValue('--metre-tempo-period') !== period) host.style.setProperty('--metre-tempo-period', period);
      if (host.getAttribute('data-metre-tempo-level') !== t.level) host.setAttribute('data-metre-tempo-level', t.level);
      if (prev && prev !== t.name) pulseCue(host, 'data-metre-tempo-shift', 360);
    }
  }
  function watchTempo() {
    for (const el of document.querySelectorAll('.pinkie-reasoning-current, .pinkie-effort-trigger .pinkie-external-tier')) {
      syncTempo(el);
      if (tempoWatched.has(el)) continue;
      tempoWatched.add(el);
      window.Pinkie?.domWatch?.createObserver(() => syncTempo(el))?.watch(el, {childList: true, characterData: true});
    }
  }
  document.addEventListener('toggle', watchTempo, true);
  document.addEventListener('input', (e) => { if (e.target?.matches?.('.chat-controls__reasoning-range')) setTimeout(watchTempo, 0); }, true);
  document.addEventListener('click', (event) => {
    const seg = event.target?.closest?.('.pinkie-baton__seg');
    if (seg && !seg.disabled && seg.getAttribute('aria-checked') !== 'true') pulseCue(seg, 'data-metre-cadence', 260);
    setTimeout(watchTempo, 0);
  }, true);
  window.addEventListener('laolao:modechange', watchTempo);
  if (document.readyState !== 'loading') setTimeout(watchTempo, 0); else document.addEventListener('DOMContentLoaded', watchTempo, {once: true});
  /* 悬停不再重复按钮上已完整显示的文字（11-16）：指针进来暂收 title、出去还原；文字被裁或纯图标照旧。 */
  function showsItsText(el) {
    const text = String(el.textContent || '').replace(/\s+/g, '');
    if (!text) return false;
    return ![el, ...el.querySelectorAll('*')].some((node) => node.scrollWidth > node.clientWidth + 1 && getComputedStyle(node).overflowX !== 'visible');
  }
  let parked = null;
  document.addEventListener('pointerover', (event) => {
    if (!isMetre()) return;
    const el = event.target?.closest?.('[title]');
    if (!el || el === parked || el.tagName === 'CANVAS' || !showsItsText(el)) return;
    if (parked && parked.isConnected && parked.dataset.metreTitle != null) { parked.setAttribute('title', parked.dataset.metreTitle); delete parked.dataset.metreTitle; }
    parked = el; el.dataset.metreTitle = el.getAttribute('title'); el.removeAttribute('title');
  }, true);
  document.addEventListener('pointerout', (event) => {
    if (!parked || parked.contains(event.relatedTarget)) return;
    if (parked.dataset.metreTitle != null && !parked.hasAttribute('title')) parked.setAttribute('title', parked.dataset.metreTitle);
    delete parked.dataset.metreTitle; parked = null;
  }, true);
  window.__pinkieMetreShowsText = showsItsText;
  window.__pinkieMetreSkin = {DECOR, apply, placePops, tempoOf, tempoPeriod, syncTempo, get on() { return applied; }};
})();

// ---- Metre 里不出现「碧琪」：设置、工作台、链接预览等共用界面的措辞 ----
// 这些界面所有模式共用，源码里写的是碧琪。在 Metre 里就地换成 Metre 的说法，离开时原样换回；
// 只看这几个界面的根节点，不碰聊天内容。只在 Metre 里挂观察器，空闲时没有开销。
(() => {
  'use strict';
  const root = document.documentElement;
  const isMetre = () => root.getAttribute('data-laolao-mode') === 'metre';
  const SCOPE = '#laolao-user-settings, #pinkie-schedules, #pinkie-connectors, #pinkie-model-setup, .pk-wb, #laolao-link-viewer, openclaw-config-page, .pinkie-shortcuts, openclaw-skills-page, openclaw-cron-page';
  const ATTRS = ['title', 'aria-label', 'placeholder', 'alt', 'data-pinkie-tooltip'];
  // 先处理说的是别的模式或产品本身的句子（碧琪就是那些模式，去掉称呼即可），最后才把助手的称呼换成 Metre。
  const RULES = [
    [/Super Pinkie|超[級级]碧琪/g, 'Metre'],
    [/碧琪的常用设置/g, '常用设置'],
    [/碧琪工作台/g, '工作台'], [/碧琪的链接预览/g, '链接预览'],
    [/碧琪的?回收站/g, '回收站'],
    [/碧琪经典/g, '经典'], [/由碧琪自动选择/g, '自动选择'],
    [/这台碧琪/g, '这台电脑'],
    [/连接碧琪(?=[^，。]*模式)/g, '连接'],
    [/，碧琪用(?=[^，。]*模式)/g, '，用'],
    [/(还没|暂时没有)连上碧琪/g, '$1连上后台'],
    [/，碧琪照常可用/g, '，照常可用'],
    [/用哪个模式的碧琪/g, '用哪个模式'],
    [/碧琪/g, 'Metre'], [/\bmetre模式/g, 'Metre 模式'],   // 11-25 ui4 A3：定时任务交给 Metre 的那条
  ];
  const LINKS = {'Configure →': '设置 →', 'Manage →': '管理 →', 'Browse →': '浏览 →', 'Connect →': '连接 →'};
  const word = (text) => {
    if (text && Object.hasOwn(LINKS, text.trim())) return text.replace(text.trim(), LINKS[text.trim()]);   // 11-24 ui2 缺陷 5：原生设置页写死的英文链接键
    if (!text || !/Super Pinkie|碧琪|\bmetre模式/.test(text)) return text;
    let out = text;
    for (const [pattern, to] of RULES) out = out.replace(pattern, to);
    return out.replace(/她/g, '它');
  };
  // 记下换过的地方：节点 → {原文, 换后}；离开 Metre 时只还原没被模块重新写过的。
  const texts = new Map(), attrs = new Map();
  const local = (el, text) => el?.closest?.('openclaw-cron-page') ? cron(word(text)) : word(text);
  const UNIT = {ms: '毫秒', s: '秒', m: '分钟', h: '小时', d: '天'}, REL = /^(in <1m|just now|in (\d+)(ms|s|m|h|d)|(\d+)(ms|s|m|h|d) ago)$/, rel = (t) => { const m = t.match(REL); return !m ? null : m[1] === 'in <1m' ? '不到 1 分钟后' : m[1] === 'just now' ? '刚刚' : m[2] ? `${m[2]} ${UNIT[m[3]]}后` : `${m[4]} ${UNIT[m[5]]}前`; };
  const cron = (text) => { const t = text?.trim(), every = t?.match(/^Every (\d+)(ms|s|m|h|d)$/), paren = t?.match(/^(.*)\(([^()]+)\)$/), next = !t ? null : every ? `每 ${every[1]} ${UNIT[every[2]]}` : rel(t) || (paren && rel(paren[2]) ? `${paren[1]}(${rel(paren[2])})` : null); return next ? text.replace(t, next) : text; };   // 11-26 ui4 A3：原生 /cron 页的相对时间（in 5h / 19h ago / 末尾的 (in 12m)）和间隔（Every 30m）；只换整段就是这几个字的文字，任务名、提示词里的英文不碰
  function rewriteText(node) {
    const value = node.nodeValue;
    const next = local(node.parentElement, value);
    if (next === value) return;
    texts.set(node, {original: value, rewritten: next});
    node.nodeValue = next;
  }
  function rewriteAttrs(el) {
    for (const name of ATTRS) {
      const value = el.getAttribute(name);
      const next = local(el, value);
      if (next === value) continue;
      let saved = attrs.get(el);
      if (!saved) attrs.set(el, saved = {});
      saved[name] = {original: value, rewritten: next};
      el.setAttribute(name, next);
    }
  }
  function rewrite(scope) {
    const walker = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT);
    for (let node; (node = walker.nextNode());) rewriteText(node);
    rewriteAttrs(scope);
    for (const el of scope.querySelectorAll('[title],[aria-label],[placeholder],[alt],[data-pinkie-tooltip]')) rewriteAttrs(el);
  }
  const watched = new Map();
  function onChange(records) {
    for (const record of records) {
      if (record.type === 'characterData') rewriteText(record.target);
      else if (record.type === 'attributes') rewriteAttrs(record.target);
      else for (const node of record.addedNodes) {
        if (node.nodeType === 3) rewriteText(node);
        else if (node.nodeType === 1) rewrite(node);
      }
    }
  }
  function attach() {
    if (!isMetre()) return;
    if (!watched.has(document)) watched.set(document, window.Pinkie?.domWatch?.watch(SCOPE, attach));   // 根节点比脚本晚出来（直接打开或刷新设置页、点出工作台）时等它出来再换
    for (const scope of document.querySelectorAll(SCOPE)) {
      if (watched.has(scope)) continue;
      rewrite(scope);
      const observer = window.Pinkie?.domWatch?.createObserver(onChange);
      observer?.watch(scope, {childList: true, characterData: true, attributes: true, attributeFilter: ATTRS});
      watched.set(scope, observer);
    }
    titleOn();
  }
  function detach() {
    for (const observer of watched.values()) observer?.disconnect();
    watched.clear();
    for (const [node, {original, rewritten}] of texts) if (node.nodeValue === rewritten) node.nodeValue = original;
    for (const [el, saved] of attrs) for (const [name, {original, rewritten}] of Object.entries(saved)) if (el.getAttribute(name) === rewritten) el.setAttribute(name, original);
    texts.clear(); attrs.clear();
    titleOff();
  }
  // 窗口 / 标签页标题：Metre 里叫 Metre（保留跑完提示的 ✓ ! ? 前缀）。
  let titleObserver = null;
  const titleWord = (title) => title.replace(/Super Pinkie|超[級级]碧琪|碧琪/g, 'Metre');
  function fixTitle() { const next = titleWord(document.title); if (next !== document.title) document.title = next; }
  function titleOn() {
    fixTitle();
    const el = document.querySelector('title');
    if (el && !titleObserver) { titleObserver = window.Pinkie?.domWatch?.createObserver(fixTitle); titleObserver?.watch(el, {childList: true, characterData: true}); }
  }
  function titleOff() {
    titleObserver?.disconnect(); titleObserver = null;
    if (/Metre$/.test(document.title)) document.title = document.title.replace(/Metre$/, 'Super Pinkie');
  }
  const sync = () => (isMetre() ? attach() : detach());
  new MutationObserver(sync).observe(root, {attributes: true, attributeFilter: ['data-laolao-mode']});
  window.addEventListener('laolao:modechange', sync);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', sync, {once: true}); else sync();
  window.__pinkieMetreWords = {word, attach, detach};
})();
