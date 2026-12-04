/* laolao-chat-usage —— 12-01 00:52 协调者派活：所有模式对话页加用量展示（碧琪模式优先，Metre 已有的不重复）。
 * 1) 每条助手回复底部一行小字，和时间戳同一排：「输入 12.3k · 输出 845 · 缓存读 9.1k (74%) · 缓存写 0」。
 *    数据从消息自带的 usage（input / output / cacheRead / cacheWrite）取，缺字段就跳过，不显示「—」。
 * 2) 对话页输入框上方一个本会话合计：「本会话 输入 X · 输出 Y · 缓存命中 Z%」，点它跳用量页（原生 /usage 路由，
 *    和 laolao-metre-usage.js 的 openUsage 同一套办法）。
 * 不新增变化观察器（用现成的 Pinkie.domWatch.poll）、不新增 window.__*：新全局挂 window.Pinkie.chatUsage。
 * chat-thread 区域：和 laolao-usage-stats.js / laolao-usage-cache.js 同一个区域，共用 laolao-token-format.js 的格式函数。
 * 纯函数（usageLine / sessionTotals / sessionTotalLine）在文件顶部、不碰 window，Node 和浏览器都能 import。 */
(() => {
  'use strict';

  // ---------- 纯函数：不碰 window，Node 和浏览器都能 import，供 node --test 用 ----------
  // 浏览器里优先用 laolao-token-format.js 已经挂好的 window.Pinkie.tokenFormat（head fragment 保证先加载）；
  // Node 下（以及脚本加载顺序被更新器打乱时）退回同一套算法的本地实现，两边规则完全一致。
  const trimZero = (s) => s.replace(/\.0$/, '');
  const localTokens = (n) => {
    if (n === null || n === undefined) return null;
    const v = Number(n);
    if (!Number.isFinite(v) || v < 0) return null;
    if (v >= 1e6) return trimZero((v / 1e6).toFixed(1)) + 'M';
    if (v >= 1e3) return trimZero((v / 1e3).toFixed(1)) + 'k';
    return String(Math.round(v));
  };
  const localPercent = (ratio) => {
    if (ratio === null || ratio === undefined) return null;
    const v = Number(ratio);
    if (!Number.isFinite(v)) return null;
    return Math.round(v * 100) + '%';
  };
  const fmt = (typeof window !== 'undefined' && window.Pinkie && window.Pinkie.tokenFormat)
    || {tokens: localTokens, percent: localPercent};

  const has = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0;

  // 一条回复的 usage 行：有缺省字段就跳过，不补 0、不显示「—」。缓存读有总输入时才算命中率。
  function usageLine(usage) {
    if (!usage || typeof usage !== 'object') return null;
    const input = has(usage.input) ? usage.input : null;
    const output = has(usage.output) ? usage.output : null;
    const cacheRead = has(usage.cacheRead) ? usage.cacheRead : null;
    const cacheWrite = has(usage.cacheWrite) ? usage.cacheWrite : null;
    const totalInput = input != null && cacheRead != null && cacheWrite != null ? input + cacheRead + cacheWrite : null;
    const parts = [];
    if (input != null) parts.push(`输入 ${fmt.tokens(input)}`);
    if (output != null) parts.push(`输出 ${fmt.tokens(output)}`);
    if (cacheRead != null) {
      const rate = totalInput > 0 ? fmt.percent(cacheRead / totalInput) : null;
      parts.push(`缓存读 ${fmt.tokens(cacheRead)}` + (rate ? ` (${rate})` : ''));
    }
    if (cacheWrite != null) parts.push(`缓存写 ${fmt.tokens(cacheWrite)}`);
    return parts.length ? parts.join(' · ') : null;
  }

  // 本会话合计：只累加 assistant 角色消息自带的 usage，user 消息的 usage 字段（如果有）不算。
  // 命中率只在真的见过缓存字段（cacheRead 或 cacheWrite）时才算；从没见过就是 null，不是 0%。
  function sessionTotals(messages) {
    if (!Array.isArray(messages)) return null;
    const totals = {input: 0, output: 0, cacheRead: 0, cacheWrite: 0};
    let seen = false;
    let cacheSeen = false;
    for (const msg of messages) {
      if (!msg || msg.role !== 'assistant' || !msg.usage || typeof msg.usage !== 'object') continue;
      for (const key of Object.keys(totals)) {
        const v = msg.usage[key];
        if (has(v)) {
          totals[key] += v;
          seen = true;
          if (key === 'cacheRead' || key === 'cacheWrite') cacheSeen = true;
        }
      }
    }
    if (!seen) return null;
    const denom = totals.input + totals.cacheRead + totals.cacheWrite;
    return Object.assign({}, totals, {rate: cacheSeen && denom > 0 ? totals.cacheRead / denom : null});
  }

  function sessionTotalLine(messages) {
    const t = sessionTotals(messages);
    if (!t) return null;
    const parts = [`输入 ${fmt.tokens(t.input)}`, `输出 ${fmt.tokens(t.output)}`];
    if (t.rate != null) parts.push(`缓存命中 ${fmt.percent(t.rate)}`);
    return '本会话 ' + parts.join(' · ');
  }

  const api = {usageLine, sessionTotals, sessionTotalLine};
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window === 'undefined') return;

  // ---------- DOM：以下只在浏览器里跑 ----------
  const ns = (window.Pinkie = window.Pinkie || {});
  if (ns.chatUsage) return;

  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  function activePane() { const panes = [...document.querySelectorAll('openclaw-chat-pane')]; return panes.find((p) => p.active === true) || panes[0] || null; }
  const isMetre = () => document.documentElement.getAttribute('data-laolao-mode') === 'metre';
  const CONTROLS = 'aside.sidebar .laolao-session-controls';

  // composer 上方的本会话合计胶囊，点它跳 /usage（原生路由优先，老版本退回 history + popstate，和 laolao-mode-switcher.js 同一套）。
  function openUsagePage() {
    const shell = document.querySelector('openclaw-app-shell');
    const nav = [shell, shell && shell.context].find((o) => o && typeof o.navigate === 'function');
    if (nav) { nav.navigate('usage'); return; }
    window.history.pushState({}, '', '/usage');
    window.dispatchEvent(new PopStateEvent('popstate'));
  }

  function usageIcon() {
    const NS = 'http://www.w3.org/2000/svg';
    const make = (tag, attrs) => {
      const node = typeof document.createElementNS === 'function'
        ? document.createElementNS(NS, tag)
        : document.createElement(tag);
      for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
      return node;
    };
    const svg = make('svg', {class: 'pinkie-ic', 'data-pinkie-ic': 'usage', viewBox: '0 0 24 24', 'aria-hidden': 'true'});
    svg.append(make('path', {d: 'M4 19.5h16M6.5 16.5v-4M10.2 16.5v-8M13.8 16.5v-5.5M17.5 16.5v-11'}));
    return svg;
  }

  // 侧栏「用量」入口：碧琪模式和其他四个模式一样加一颗，和「搜索」「作品」同一类侧栏条目（pinkie-sidebar-entry，
  // 底色字色归 sidebar 区域统一管）。Metre 已有自己那颗（laolao-metre-usage.js 的 pk-metre-nav--usage），这里不碰、不重复。
  function ensureSidebarEntry() {
    if (isMetre()) return;
    const controls = document.querySelector(CONTROLS);
    if (!controls) return;
    if (controls.querySelector('.pk-chat-usage-nav')) return;
    const btn = el('button', 'pinkie-sidebar-entry pinkie-sidebar-entry--usage pk-chat-usage-nav');
    btn.type = 'button';
    btn.setAttribute('aria-label', '打开用量页：按天、按模型看令牌和估算花费');
    btn.append(usageIcon(), el('span', '', '用量'));
    btn.addEventListener('click', openUsagePage);
    controls.append(btn);
  }

  // 每条助手回复底下一行：和 chat-group-footer__meta 里的时间戳同一排，静息时淡色（和原生时间戳同一套不透明度）。
  function paintReplies(pane, history) {
    if (!Array.isArray(history)) return;
    const thread = pane.querySelector('.chat-thread-inner') || pane;
    for (const group of thread.querySelectorAll('.chat-group.assistant')) {
      if (group.closest('.pinkie-session-cards') || group.classList.contains('chat-group--timeline-step')) continue;
      const meta = group.querySelector('.chat-group-footer__meta, .chat-group-footer');
      if (!meta) continue;
      const bubbles = [...group.querySelectorAll('.chat-bubble[data-message-id]')];
      let usage = null;
      for (const bubble of bubbles) {
        const matcher = window.__pinkieMessageActions && window.__pinkieMessageActions.historyItem;
        const id = String(bubble.dataset.messageId || '');
        const item = (matcher && matcher(id, history)) || history.find((m) => {
          const directId = m && (m.id || m.messageId);
          if (directId && id.startsWith('msg:' + directId + ':')) return true;
          if (m && typeof m.timestamp === 'number') return id.startsWith(`msg:${m.role || 'unknown'}:${m.timestamp}:`);
          return false;
        });
        if (item && item.usage) usage = item.usage;
      }
      const line = usageLine(usage);
      let node = meta.querySelector(':scope > .pk-chat-usage-line');
      if (!line) { if (node) node.remove(); continue; }
      if (!node) { node = el('span', 'pk-chat-usage-line'); meta.append(node); }
      if (node.textContent !== line) node.textContent = line;
    }
  }

  function paintTotal(history) {
    const meta = document.querySelector('.agent-chat__composer-meta');
    let chip = document.querySelector('.pk-chat-usage-total');
    const line = sessionTotalLine(history);
    if (!meta || !line) { if (chip) chip.remove(); return; }
    if (!chip) {
      chip = el('button', 'pk-chat-usage-total');
      chip.type = 'button';
      chip.setAttribute('aria-label', '本会话用量，点开用量页看明细');
      chip.addEventListener('click', openUsagePage);
      meta.prepend(chip);
    }
    if (chip.parentElement !== meta) meta.prepend(chip);
    if (chip.textContent !== line) chip.textContent = line;
  }

  function paint() {
    ensureSidebarEntry();
    const pane = activePane();
    if (!pane) return;
    if (isMetre()) return; // Metre 自己的用量展示在 laolao-metre-perm.js，这里不插手、不重复
    const history = pane.state && pane.state.chatMessages;
    paintReplies(pane, history);
    paintTotal(history);
  }

  if (window.Pinkie && window.Pinkie.domWatch && window.Pinkie.domWatch.poll) window.Pinkie.domWatch.poll(paint, 1200);
  // 侧栏会话区每次重画都会把控件组一起清空重建（laolao-session-list.js 的 render()：
  // controls.replaceChildren()），「用量」入口被摘掉后要等 1200ms 的轮询才会补回来，
  // 这段空档里控件组矮一行、下面的会话行跟着往上挪，B11·S5 量到的高亮行时间就会偏位。
  // 和 laolao-session-board.js:277 同一个做法：用现成的 domWatch.watch 盯控件组重新出现，
  // 一帧内补回去，不新增观察器。
  if (window.Pinkie && window.Pinkie.domWatch && window.Pinkie.domWatch.watch) {
    window.Pinkie.domWatch.watch('aside.sidebar .laolao-session-controls', ensureSidebarEntry);
  }
  window.addEventListener('pinkie:session-selected', paint);
  window.addEventListener('pinkie:gateway-event', (event) => {
    const detail = event.detail || {};
    if (detail.event === 'chat' && detail.payload && detail.payload.state === 'final') setTimeout(paint, 300);
  });
  paint();

  ns.chatUsage = Object.freeze({usageLine, sessionTotals, sessionTotalLine, paint, openUsagePage});
})();
