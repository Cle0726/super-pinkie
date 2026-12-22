/* Metre 总谱数据。board 读八块、memory 读项目记忆；开着靠事件合并刷新，关闭后只读待处理数。
 * 断线保留最后一帧并置灰，慢请求、超时、无活动和运行中看门狗分开处理。 */
(() => {
  'use strict';
  if (window.__pinkieMetreBoardData) return;

  const root = document.documentElement;
  const isMetre = () => root.getAttribute('data-laolao-mode') === 'metre';
  const board = () => window.__pinkieMetreBoard;
  const rpc = (method, params, timeout = 8000) => typeof window.__laolaoSidebar?.gwRequest === 'function'
    ? window.__laolaoSidebar.gwRequest(method, params, timeout) : Promise.reject(new Error('offline'));
  const sessionKey = () => {
    try { const key = new URL(location.href).searchParams.get('session') || ''; return /^agent:metre:/.test(key) ? key : ''; }
    catch { return ''; }
  };
  const esc = (text) => String(text ?? '').replace(/[&<>"]/g, (ch) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[ch])); const connOnline = () => window.__pinkieRunStatus?.state?.conn?.online !== false;   // 连接状态只认一份：run-status 读的原生网关仓库（后台带读的也是这一份）
  const h = (tag, cls, html) => { const node = document.createElement(tag); if (cls) node.className = cls; if (html != null) node.innerHTML = html; return node; };
  const clock = (at) => { if (!at) return '—'; const d = new Date(at); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
  const clockSec = (at) => { const d = new Date(at); return `${clock(at)}:${String(d.getSeconds()).padStart(2, '0')}`; };
  const span = (ms) => {
    if (!(ms > 0)) return '—';
    const s = Math.round(ms / 1000);
    if (s < 60) return `${s} 秒`;
    const m = Math.floor(s / 60);
    return m < 60 ? `${m}:${String(s % 60).padStart(2, '0')}` : `${Math.floor(m / 60)} 小时 ${m % 60} 分`;
  };
  const tokens = (n) => !(n > 0) ? '0' : n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e4 ? Math.round(n / 1e3) + 'k' : n >= 1e3 ? (n / 1e3).toFixed(1) + 'k' : String(n);
  // 空状态（11-16）：左边一个像素画的没亮灯的谱台——「这一声部还没开始」（和背景里的谱台是同一样东西），右边一句说明
  const REST = ['...###...', '#########', '#...#...#', '#.#.#.#.#', '#...#...#', '#########', '....#....', '....#....', '....#....', '...###...', '..#.#.#..', '.#..#..#.'];
  const restGlyph = (() => {
    let dots = '';
    REST.forEach((row, y) => [...row].forEach((c, x) => { if (c === '#') dots += `<rect x="${x * 2}" y="${y * 2}" width="2" height="2"/>`; }));
    return `<svg class="pk-mb-rest" viewBox="0 0 18 24" shape-rendering="crispEdges" aria-hidden="true">${dots}</svg>`;
  })();
  const empty = (text) => { const node = h('div', 'pk-mb-empty pk-mb-empty--rest', `${restGlyph}<span>${esc(text)}</span>`); return node; };
  const KIND = {dispatch: ['分谱', 'run'], report: ['交回', 'done'], end: ['奏完', 'done'], error: ['出错', 'fail'], stop: ['收住', 'wait'], memory: ['记忆', 'done'], message: ['消息', 'wait'], session_replaced: ['换记录', 'wait']};
  // K8-4：「此刻」只说一个状态词，不重复「等你」卡标题上已经有的数字（METRE-BOARD-SPEC.md 第一节 ①）。
  const stripPendingCount = (text) => String(text || '').replace(/（\d+）$/, '');
  // 柱状图左边的短名（两个字，放得下）；完整的类别名在悬停提示里。
  const MEMORY_CATS = {overview: '概况', structure: '结构', commands: '命令', conventions: '规矩', decisions: '决定',
    preferences: '偏好', pitfalls: '踩坑', people: '协作', open: '待办'};
  const MEMORY_FULL = {overview: '项目概况', structure: '目录和关键文件', commands: '怎么跑、测、打包', conventions: '规矩', decisions: '定下的事',
    preferences: '偏好', pitfalls: '踩过的坑', people: '协作者', open: '没做完的'};

  let data = null;          // 上一次成功拿到的整份数据
  let stale = false, staleWhy = '', lastAt = 0, pendingTimer = 0, inflight = false, again = false, badgeAt = 0, memoryQuery = '', watchTimer = 0, slowTimer = 0;
  let dataAt = 0;            // 上一次成功读到数据的本机时间
  // 11-23 刷新的过渡：记住上一次每段声部条的位置（%）、「现在」那条线、出现过的声部和小节。新出现的淡入；条和线从上一次的位置长 / 移过去
  //   （skin 里的 .is-new / .is-moving 动画，只动 opacity 和 transform，不改排版——总谱「刷新不乱跳」照旧）。第一次画不动。
  let prevGeo = null, prevNow = null, prevEvents = null;
  const RPC_MS = 45_000;     // 读总控台最多等这么久，过了算后端没回话
  const SLOW_MS = 8_000;     // 等过这么久就提示「回得慢」
  const QUIET_MS = 90_000;   // 在跑的会话超过这么久没动静，就标「没动静」
  const WATCH_MS = 20_000;   // 有东西在跑时，最多隔这么久主动读一次

  // ---------- 各块 ----------
  function planNode(plan) {
    if (!plan?.items?.length) return empty('暂无节目单');
    const list = h('ol', 'pk-mb-steps');
    for (const item of plan.items) {
      const state = {done: 'done', active: 'run', pending: 'wait', blocked: 'fail'}[item.status] || 'wait';
      const meta = {done: '做完', active: '进行中', pending: '', blocked: '卡住', 'stale-active': '断线前在做', 'idle-active': '停在这一步'}[item.status] || '';
      list.append(h('li', '', `<i aria-hidden="true"></i><span>${esc(item.text)}</span><em>${meta}</em>`));
      list.lastChild.dataset.state = state;
    }
    const wrap = h('div', '');
    if (plan.title) wrap.append(h('p', 'pk-mb-sub', esc(plan.title)));
    wrap.append(list);
    return wrap;
  }

  function sessionsNode(sessions, now, draft) {
    const boxes = (sessionsNode.openMessageBoxes ??= new Map()), live = new Set(sessions.map((s) => s.key)); for (const [key, form] of boxes) if (!live.has(key)) { boxes.delete(key); form.remove(); }   // 打开中的发消息表单挂函数上（单独切源码进 VM 的测试也拿得到），声部这轮没了就清掉
    if (!sessions.length) { prevGeo = prevGeo || new Map(); return empty('暂无声部'); }
    const from = Math.min(...sessions.map((s) => s.spans[0]?.from || s.startedAt || now)), total = Math.max(60_000, now - from);
    const pct = (t) => Math.max(0, Math.min(100, ((t - from) / total) * 100));
    const score = h('div', 'pk-mb-score'), geo = new Map(), first = !prevGeo;
    const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => `<b>${span(total * f) === '—' ? '0' : span(total * f)}</b>`).join('');
    score.append(h('div', 'pk-mb-score__ruler', `<span></span><div>${ticks}</div><span></span>`));
    for (const s of sessions) {
      const row = h('div', 'pk-mb-score__row' + (!first && !prevGeo.has(s.key) ? ' is-new' : ''));
      row.dataset.state = s.state; geo.set(s.key, true);
      const role = s.roleName || s.role, label = [role || s.modeName, s.model].filter(Boolean).join(' · ');
      const custom = role && s.roleSource === 'user' ? '<span class="pk-mb-role-badge">自定义</span>' : '';
      const part = h('div', 'pk-mb-score__part', `<strong title="${esc(s.title)}">${esc(s.title)}</strong>`);
      part.append(h('small', role ? 'pk-mb-role-label' : '', esc(label) + custom));
      const track = h('div', 'pk-mb-score__track');
      s.spans.forEach((sp, n) => {
        const block = h('i'), left = pct(sp.from), width = Math.max(0.8, pct(sp.to) - left), old = prevGeo?.get(s.key + '#' + n) || (first ? null : [left, 0]);
        block.dataset.state = sp.kind === 'run' ? 'run' : sp.kind;
        block.style.left = left + '%';
        block.style.width = width + '%';
        if (old && (Math.abs(old[0] - left) > 0.05 || Math.abs(old[1] - width) > 0.05)) { block.classList.add('is-moving'); block.style.setProperty('--mb-dx', ((old[0] - left) / width * 100).toFixed(2) + '%'); block.style.setProperty('--mb-s', (old[1] / width).toFixed(4)); }
        geo.set(s.key + '#' + n, [left, width]);
        track.append(block);
      });
      const used = s.endedAt && s.startedAt ? s.endedAt - s.startedAt : s.startedAt ? now - s.startedAt : 0;
      const quiet = s.status === 'running' && s.lastActiveAt ? now - s.lastActiveAt : 0, silent = quiet > QUIET_MS;
      const meta = h('div', 'pk-mb-score__meta', `<span class="pk-mb-chip" data-state="${silent ? 'wait' : s.state}">${esc(silent ? '没动静' : s.statusText)}</span><time>${span(used)}</time>`);
      const line = h('div', 'pk-mb-score__line'), bits = [];
      if (silent) bits.push(`<b class="pk-mb-fail">${span(quiet)} 没有动静：可能在重试或卡住，可以打开看看或停掉</b>`);
      else if (s.doing) bits.push(`在${esc(s.doing)}`);
      if (s.usage?.input || s.usage?.output) bits.push(`用量 ${tokens(s.usage.input)} 进 / ${tokens(s.usage.output)} 出`);
      else if (s.usage?.total) bits.push(`用量 ${tokens(s.usage.total)}`);
      if (s.error) bits.push(`<b class="pk-mb-fail">失败：${esc(s.error)}</b>`);
      line.innerHTML = `<span>${bits.join(' · ') || '&nbsp;'}</span>`; if (!bits.length) line.classList.add('is-empty');   // 没有说明文字：这一行不占高度，按钮浮在行的右边（board.css）
      const acts = h('div', 'pk-mb-score__acts');
      const btn = (text, fn, title) => { const b = h('button', 'pk-mb-act', text); b.type = 'button'; if (title) b.title = title; b.addEventListener('click', fn); acts.append(b); return b; };
      btn('打开', () => window.__laolaoSidebar?.navigateSession?.(s.key));
      if (s.status === 'running') btn('停止', async (ev) => { ev.currentTarget.disabled = true; try { if (!s.external) await rpc('chat.abort', {sessionKey: s.key, preserveSideRuns: false}, 12_000); else if (s.threadId) await rpc('pinkie.engines.stop', {threadId: s.threadId}, 30_000); } catch {} refreshSoon(); });   // 外部引擎声部不吃 chat.abort，走引擎的停止接口
      btn('发消息', () => messageBox(row, s)).dataset.mbMessage = '';
      line.append(acts); row.append(part, track, meta, line); score.append(row);
      const box = boxes.get(s.key);
      if (box && box === draft?.form && row.moveBefore) draft.row = row; else if (box) row.append(box);
    }
    const now$ = h('div', 'pk-mb-score__now'), nowPct = pct(now); now$.setAttribute('aria-hidden', 'true');
    now$.innerHTML = `<i style="left:${nowPct}%"></i>`;
    if (prevNow != null && Math.abs(prevNow - nowPct) > 0.05) { now$.classList.add('is-moving'); now$.style.setProperty('--mb-dx', (prevNow - nowPct).toFixed(2) + '%'); }
    prevGeo = geo; prevNow = nowPct; score.append(now$);
    const wrap = h('div', 'pk-mb-scroll-x'), out = h('div', ''); wrap.append(score);
    const legend = h('div', 'pk-mb-legend', `${[['done', '奏完'], ['run', '在奏'], ['fail', '出错'], ['wait', '候场 / 收住']].map(([s, t]) => `<span><i data-state="${s}"></i>${t}</span>`).join('')}<span class="pk-mb-legend__now"><i></i>现在</span>`);
    out.append(wrap, legend); return out;
  }

  function closeMessageBox(key, form) { const boxes = sessionsNode.openMessageBoxes; if (boxes?.get(key) === form) boxes.delete(key); form.remove(); }   // 发完 / Esc / 声部消失都走这里，免得下次刷新把旧表单搬到新行
  function messageBox(row, s) {
    if (row.querySelector('.pk-mb-msg')) return;
    const form = h('form', 'pk-mb-msg', `<input type="text" maxlength="2000" placeholder="发给「${esc(s.title)}」…" aria-label="发给子会话的消息"><button type="submit">发送</button>`); (sessionsNode.openMessageBoxes ??= new Map()).set(s.key, form); const input = form.querySelector('input');
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const text = input.value.trim();
      if (!text) return;
      form.querySelector('button').disabled = true;
      try {
        await (s.external ? rpc('pinkie.engines.say', {sessionKey: s.key, text}, 60_000) : rpc('chat.send', {sessionKey: s.key, message: text, idempotencyKey: 'pinkie-board-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8)}, 12_000)); // 外部引擎的声部：递给引擎
        closeMessageBox(s.key, form); refreshSoon();
      } catch { form.querySelector('button').disabled = false; input.setCustomValidity('没发出去，再试一次'); input.reportValidity(); }
    });
    input.addEventListener('keydown', (ev) => {
      if (ev.key !== 'Escape' || ev.isComposing) return;
      const opener = form.parentElement?.querySelector('[data-mb-message]');
      ev.stopPropagation(); closeMessageBox(s.key, form);
      if (document.activeElement === document.body && board()?.isOpen) opener?.focus({preventScroll: true});
    });
    row.append(form); input.focus();
  }
  function pendingNode(pending) {
    if (!pending.length) return empty('暂无');
    const wrap = h('div', 'pk-mb-cues');
    for (const item of pending) {
      const cue = h('div', 'pk-mb-cue', `<small>${item.fromChild ? '来自子会话：' : ''}${esc(item.title)} · ${item.kind === 'ask_user' ? '等你回答' : '等你确认'} · ${clock(item.askedAt)}${item.expiresAt > Date.now() ? ` · 还剩 ${span(item.expiresAt - Date.now())}` : ''}</small><p>${esc(item.text)}</p>`);
      const opts = h('div', 'pk-mb-cue__opts');
      const go = h('button', 'pk-mb-act', '去回答');
      go.type = 'button'; go.dataset.primary = '';
      go.addEventListener('click', () => window.__laolaoSidebar?.navigateSession?.(item.sessionKey));
      opts.append(go);
      cue.append(opts);
      wrap.append(cue);
    }
    return wrap;
  }
  function timelineNode(timeline) {
    const items = [...(timeline || []), ...(window.Pinkie?.threadEvents?.timelineEntries?.(sessionKey()) || [])];
    if (!items.length) { prevEvents = prevEvents || new Set(); return empty('暂无记录'); }
    const list = h('ol', 'pk-mb-events'), seen = new Set();
    for (const item of items) {
      const [word, state] = KIND[item.kind] || [item.kind, 'wait'], key = `${item.at}|${item.kind}|${item.sequence || ''}|${item.text}`;
      const li = h('li', prevEvents && !prevEvents.has(key) ? 'is-new' : '', `<time>${clock(item.at)}</time><i aria-hidden="true"></i><b>${word}</b><span>${esc(item.text)}</span>`);
      li.dataset.state = state; if (item.sequence != null) { li.dataset.threadSeq = String(item.sequence); li.dataset.eventKind = item.kind; if (item.reason) li.dataset.replaceReason = item.reason; if (item.previousSessionKey) li.dataset.prevSession = item.previousSessionKey; if (item.newSessionKey) li.dataset.newSession = item.newSessionKey; }
      list.append(li); seen.add(key);
    }
    prevEvents = seen;
    return list;
  }
  function changesNode(changes) {
    if (!changes.length) return empty('暂无改动');
    const wrap = h('div', 'pk-mb-files');
    for (const group of changes) {
      wrap.append(h('h4', '', `${esc(group.title)}<small>${group.files.length} 个文件</small>`));
      const list = h('ul', '');
      for (const file of group.files) {
        const total = Math.max(file.added + file.removed, 1), on = Math.round((file.added / total) * 5);
        const li = h('li', '', `<button type="button" class="pk-mb-file" title="在工作台里打开：${esc(file.path)}">${esc(file.path)}</button><em class="add">+${file.added}</em><em class="del">−${file.removed}</em><u aria-hidden="true">${[0, 1, 2, 3, 4].map((i) => `<i class="${i < on ? 'add' : 'del'}"></i>`).join('')}</u>`);
        li.querySelector('button').addEventListener('click', () => { void window.__pinkieWorkbench?.open?.(file.path, {pinned: true}); });
        list.append(li);
      }
      wrap.append(list);
    }
    return wrap;
  }
  function runtimeNode(rt, overview) {
    const C = 2 * Math.PI * 34;
    const ratio = rt.context?.max ? Math.min(1, rt.context.used / rt.context.max) : 0;
    const pts = (rt.series || []).map(([, v]) => v);
    const max = Math.max(1, ...pts);
    const line = pts.length > 1 ? pts.map((v, i) => `${i ? 'L' : 'M'}${(i * (200 / (pts.length - 1))).toFixed(1)} ${(46 - (v / max) * 40).toFixed(1)}`).join(' ') : '';
    const svg = (w, hgt, body, cls = '') => `<svg class="pk-mb-svg ${cls}" viewBox="0 0 ${w} ${hgt}" role="img" preserveAspectRatio="xMidYMid meet">${body}</svg>`;
    const wrap = h('div', '');
    wrap.append(h('div', 'pk-mb-tempo', `
      <div class="pk-mb-gauge">${svg(92, 92, `<circle class="ring" cx="46" cy="46" r="34"/><circle class="ring-a" cx="46" cy="46" r="34" stroke-dasharray="${(C * ratio).toFixed(1)} ${C.toFixed(1)}" transform="rotate(-90 46 46)"/>`)}<div><strong>${rt.context?.max ? Math.round(ratio * 100) + '%' : '—'}</strong><small>上下文</small></div></div>
      <div class="pk-mb-spark"><div><small>用量</small><strong>${tokens((rt.usage?.input || 0) + (rt.usage?.output || 0))}</strong></div>${line ? svg(200, 52, `<path class="grid" d="M0 12h200M0 30h200M0 48h200"/><path class="area" d="${line} L200 52 L0 52 Z"/><path class="spark" d="${line}"/>`, 'pk-mb-svg--fill') : '<p class="pk-mb-empty">暂无用量</p>'}</div>`));
    const health = h('ul', 'pk-mb-health');
    const add = (state, name, text) => { const li = h('li', '', `<i></i><span>${esc(name)}</span><em>${esc(text)}</em>`); li.dataset.state = state; health.append(li); };
    add(connOnline() ? 'done' : 'fail', '网关', connOnline() ? '已连接' : '连接断了，正在重连');
    for (const m of rt.models || []) add(m.health === 'fail' ? 'fail' : m.health === 'ok' ? 'done' : 'wait', m.id, m.health === 'fail' ? `出错：${m.lastError || '原因没记下'}` : m.health === 'ok' ? '正常' : '还没调用过');
    add('wait', '声部上限', `在奏 ${overview?.running ?? '—'} / ${overview?.limit ?? '—'} · 这一轮已开 ${overview?.started ?? '—'} / ${overview?.cap ?? '—'}`);
    const roles = rt.metreRoles;
    const counts = roles ? `合格 ${roles.valid} 张 · 不合格 ${roles.invalid} 张` : '暂时读不到';
    add(!roles ? 'wait' : roles.invalid ? 'fail' : 'done', '角色卡', counts);
    wrap.append(health);
    if (roles?.issues?.length) {
      const details = h('details', 'pk-mb-role-issues');
      // The dashboard replaces its nodes when fresh data arrives. Keep the
      // reasons open if the reader had already expanded them.
      details.open = Boolean(document.querySelector('#pk-metre-board .pk-mb-role-issues')?.open);
      const issues = h('ul', 'pk-mb-errors');
      for (const issue of roles.issues) {
        const source = issue.source === 'user' ? '自定义' : '官方';
        issues.append(h('li', '', `${esc(issue.file || '角色卡')}（${source}）：${esc(issue.reason)}`));
      }
      details.append(h('summary', '', '查看不合格原因'), issues);
      wrap.append(details);
    }
    if (rt.errors?.length) {
      const errs = h('ul', 'pk-mb-errors');
      for (const e of rt.errors) errs.append(h('li', '', `<time>${clock(e.at)}</time> ${esc(e.text)}`));
      wrap.append(h('h4', 'pk-mb-sub', '最近的出错'), errs);
    }
    return wrap;
  }
  let rawFrame;
  function fillRaw(b, view) {
    const raw = view.raw || [], key = sessionKey(), scope = key && JSON.stringify([key, view.sessionKey]);
    if (!raw.length) return b.fill('raw', empty('暂无日志'));
    const current = scope && rawFrame?.b === b && rawFrame.scope === scope && rawFrame.details.isConnected && rawFrame.details;
    const details = current || h('details', 'pk-mb-raw', '<summary></summary><pre class="pk-mb-log"></pre>');
    details.querySelector('summary').textContent = `展开 ${raw.length} 条事件`;
    details.querySelector('pre').innerHTML = raw.slice().reverse().map((item) => `<span><time>${clockSec(item.at)}</time> <b>${esc(item.event)}</b> ${esc(Object.entries(item.data || {}).map(([k, v]) => `${k}=${v}`).join(' '))}</span>`).join('\n');
    if (!current) { rawFrame = {b, scope, details}; b.fill('raw', details); }
  }
  // ---------- 项目规矩（G4）：project-brief.mjs 读给模型的那几个文件，在这里露出来，点开在工作台里改 ----------
  const RULE_FILES = ['AGENTS.md', 'CLAUDE.md', 'CONTRIBUTING.md', '.cursorrules', 'GEMINI.md'];
  function rulesNode(found) {
    const row = h('div', 'pk-mb-rules', '<h4>项目规矩<small>Metre 动手前先读</small></h4>');
    if (!found.length) { row.append(h('p', 'pk-mb-rules__none', '暂无规则')); return row; }
    const list = h('ul', '');
    for (const name of found) {
      const li = h('li', '', `<button type="button" class="pk-mb-file" title="在工作台里打开：${esc(name)}"><bdi>${esc(name)}</bdi></button>`);
      li.querySelector('button').addEventListener('click', () => { void window.__pinkieWorkbench?.open?.(name, {pinned: true}); });
      list.append(li);
    }
    row.append(list);
    return row;
  }
  // ---------- 项目记忆（第 9 区）：可钉住、编辑、删除、搜索 ----------
  async function memoryNode(key) {
    const params = memoryQuery ? {sessionKey: key, action: 'search', query: memoryQuery} : {sessionKey: key, action: 'list'};
    const [stats, listed, ruled] = await Promise.all([rpc('pinkie.metre.memory', {sessionKey: key, action: 'stats'}), rpc('pinkie.metre.memory', params),
      rpc('pinkie.fs.stat', {sessionKey: key, paths: RULE_FILES}).catch(() => null)]);
    if (!stats || stats.ok === false) return empty(stats?.error || '项目记忆暂时读不到。');
    const items = listed?.items || [];
    const wrap = h('div', 'pk-mb-memory');
    const cats = h('div', 'pk-mb-memory__cats');
    cats.append(h('div', 'pk-mb-memory__folder', `<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" aria-hidden="true"><path d="M3 5.5h5l1.5 2H17v8.5H3z"/></svg>${esc(stats.folder ? `现在用的是：${stats.name || stats.folder}` : '现在没绑文件夹')}<small>${Number.isFinite(stats.count) ? stats.count : Object.values(stats.byCategory || {}).reduce((s, n) => s + (+n || 0), 0)} 条 · 了解 ${Number.isFinite(stats.known) ? stats.known : Object.values(stats.byCategory || {}).filter((n) => +n > 0).length} / 9 类</small>`));
    const max = Math.max(1, ...Object.values(stats.byCategory || {}));
    const shades = ['v1', 'v2', 'v3', 'v4', 'v5'];
    Object.entries(MEMORY_CATS).forEach(([cat, name], i) => {
      const n = stats.byCategory?.[cat] || 0;
      cats.append(h('div', 'pk-mb-bar', `<span title="${MEMORY_FULL[cat]}">${name}</span><u><i data-v="${shades[i % 5]}" style="width:${Math.round((n / max) * 100)}%"></i></u><em>${n}</em>`));
    });
    // 读不到（旧网关没有 fs.stat）就不画这一行，记忆照常显示
    if (Array.isArray(ruled?.stats)) cats.append(rulesNode(ruled.stats.filter((s) => s.exists && s.kind === 'file').map((s) => s.path)));
    const side = h('div', 'pk-mb-memory__side'); let notice;
    const save = async (params, message) => { if (notice) notice.remove(); const result = await rpc('pinkie.metre.memory', {sessionKey: key, ...params}).catch(() => null); if (result && result.ok !== false) { void fillMemory(key); return true; } notice = h('div', 'pk-mb-errors', message); notice.setAttribute('role', 'alert'); side.append(notice); return false; };
    const search = h('input', 'pk-mb-search');
    search.type = 'search'; search.placeholder = '搜索记忆'; search.value = memoryQuery; search.setAttribute('aria-label', '搜索项目记忆');
    search.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { memoryQuery = search.value.trim(); void fillMemory(key); } });
    side.append(search);
    const list = h('ul', 'pk-mb-memory__list');
    if (!items.length) list.append(h('li', 'pk-mb-empty', memoryQuery ? '没搜到' : '暂无记忆'));
    items.sort((a, b) => Number(b.pinned) - Number(a.pinned) || (b.updatedAt || 0) - (a.updatedAt || 0));
    for (const item of items.slice(0, 60)) {
      const li = h('li', '', `<b data-v="${shades[Object.keys(MEMORY_CATS).indexOf(item.category) % 5] || 'v1'}">${esc(item.categoryName || item.category)}</b><span title="${esc(item.confidenceName || '')}">${esc(item.text)}</span>`);
      const acts = h('span', 'pk-mb-memory__acts');
      const act = (text, fn) => { const b = h('button', 'pk-mb-act', text); b.type = 'button'; b.addEventListener('click', fn); acts.append(b); };
      act(item.pinned ? '取消钉住' : '钉住', () => save({action: 'pin', id: item.id, pinned: !item.pinned}, item.pinned ? '没取消钉住，再试一次' : '没钉住，再试一次'));
      act('编辑', () => {
        const text = li.querySelector('span');
        const input = h('input', 'pk-mb-edit'); input.value = item.text; input.maxLength = 400;
        text.replaceWith(input); input.focus();
        input.addEventListener('keydown', async (ev) => {
          if (ev.key === 'Escape') { ev.stopPropagation(); void fillMemory(key); }
          if (ev.key === 'Enter' && input.value.trim() && !(await save({action: 'edit', id: item.id, text: input.value.trim()}, '没保存，再试一次'))) input.replaceWith(text);
        });
      });
      act('删除', async (ev) => {
        const b = ev.currentTarget;
        if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = '确定删除'; return; }
        if (!(await save({action: 'delete', id: item.id}, '没删除，再试一次'))) { b.dataset.sure = ''; b.textContent = '删除'; }
      });
      li.append(acts);
      list.append(li);
    }
    side.append(list);
    wrap.append(cats, side);
    return wrap;
  }
  async function fillMemory(key) {
    if (!key) { board()?.fill('memory', empty('先打开 Metre 会话')); return; }
    try { const node = await memoryNode(key); if (key === sessionKey()) keep(() => board()?.fill('memory', node)); } catch { /* 断线时保留上一次 */ }
  }
  // 总谱会在请求期间重画；按会话和操作保留忙状态，不把别的会话锁住。
  const pendingActions = new Map();
  function pendingButton(btn, label) {
    Object.assign(btn, {disabled: true, textContent: label});
    btn.setAttribute('aria-busy', 'true');
  }
  function overview(o = {}, now) {   // 数据缺 overview 时也照常画（以前会抛错，被当成断线）
    const b = board();
    const parentQuiet = o.parentRunning && o.parentLastActiveAt ? now - o.parentLastActiveAt : 0;
    b.setStat('state', stale ? ({timeout: '没回话', error: '没读到'}[staleWhy] || '连接断了') : parentQuiet > QUIET_MS && o.state === 'Metre 在做' ? `Metre ${span(parentQuiet)}没动静` : (stripPendingCount(o.state) || '—'));
    b.setStat('elapsed', o.startedAt ? span(now - o.startedAt) : '—');
    // 断线时 overview 可能只剩一半字段：没有的数写「—」，不写 undefined
    const n = (v) => (v == null || Number.isNaN(v) ? '—' : v);
    b.setStat('running', `${n(o.running)}/${n(o.limit)}`);
    b.setStat('returned', `${n(o.returned)} · ${n(o.failed)}`);
    const key = sessionKey();
    const run = async (btn, label, request) => {
      const action = btn.dataset.metreAction, id = key + ':' + action;
      if (pendingActions.has(id) || key !== sessionKey()) return;
      pendingActions.set(id, label);
      pendingButton(btn, label);
      try {
        const result = await request();
        if (result?.ok === false && sessionKey() === key) window.__laolaoSidebar?.toast?.(result.error || '没成功，再点一次');
      } catch {
        if (sessionKey() === key) window.__laolaoSidebar?.toast?.('没成功，再点一次');
      } finally {
        pendingActions.delete(id);
        if (sessionKey() === key) refreshSoon(0);
      }
    };
    b.enableActions({
      pause: btn => run(btn, o.paused ? '继续中…' : '暂停中…',
        () => rpc('pinkie.metre.pause', {key, paused: !o.paused})),
      stop: btn => run(btn, o.stopped ? '恢复中…' : '收住中…', () =>
        o.stopped ? rpc('pinkie.metre.resume', {sessionKey: key}, 12_000) : rpc('pinkie.metre.stopAll', {key}, 20_000)),
    });
    const page = document.getElementById('pk-metre-board');
    const pauseBtn = page?.querySelector('[data-metre-action="pause"]');
    const stopBtn = page?.querySelector('[data-metre-action="stop"]');
    if (pauseBtn) { pauseBtn.textContent = o.paused ? '继续分谱' : '暂停分谱'; pauseBtn.setAttribute('aria-pressed', String(o.paused)); }
    if (stopBtn) { stopBtn.textContent = o.stopped ? '接着奏' : '全体收住'; stopBtn.setAttribute('aria-pressed', String(!!o.stopped)); }
    for (const btn of [pauseBtn, stopBtn]) {
      if (!btn) continue;
      const pending = pendingActions.get(key + ':' + btn.dataset.metreAction);
      if (pending) pendingButton(btn, pending);
      else btn.removeAttribute('aria-busy');
    }
  }
  function badge(count) {
    const set = (host, cls) => {
      if (!host) return;
      let node = host.querySelector('.' + cls);
      if (!count) { node?.remove(); return; }
      if (!node) { node = h('span', cls); host.append(node); }
      node.textContent = String(count);
      node.setAttribute('aria-label', `${count} 件等你处理`);
    };
    set(document.querySelector('.pk-metre-nav--board'), 'pk-mb-badge');
    set(document.querySelector('#pk-metre-board-pending .pk-metre-board__card-head h3'), 'pk-mb-count');
  }
  // 顶上那一条说明：断线 / 没回话 / 回得慢 共用一个位置。
  function notice(html) {
    const page = document.getElementById('pk-metre-board');
    if (!page) return;
    let note = page.querySelector('.pk-metre-board__notice');
    // 这一条在滚动区最顶上：加上、拿掉、换字都会把下面整片往下推或往上拽，也走 keepPlace。
    keep(() => {
      if (!html) { note?.remove(); return; }
      if (!note) { note = h('p', 'pk-metre-board__notice'); page.querySelector('.pk-metre-board__scroll')?.prepend(note); }
      note.setAttribute('role', 'status');
      note.innerHTML = html;
    });
  }
  // 两种「拿不到现在的情况」：连接断了（lost），或者连着但后端 RPC_MS 都没回话（timeout，卡住或太忙）。
  // 两种都按断线处理：数据变灰、「在跑」改成「断线前在跑」，不显示成还在跑，也不显示成做完。
  function setStale(on, reason = 'lost') {
    stale = on; staleWhy = on ? reason : '';
    const page = document.getElementById('pk-metre-board');
    if (!page) return;
    page.classList.toggle('is-stale', on);
    if (!on) { notice(''); return; }
    notice(reason === 'timeout'
      ? `<b>没回话</b>后端 ${Math.round(RPC_MS / 1000)} 秒没有回话（卡住或太忙），正在重试。下面是之前读到的数据，不代表还在跑，也不代表已经做完。`
      : reason === 'error' ? '<b>没读到</b>连接是好的，这次没读到总谱的数据，正在重试。下面是之前读到的数据。' : '<b>断线</b>连接断了，正在重连。下面是断线前的数据，不代表已经做完。');
  }
  // 还没到 RPC_MS、但已经等了 SLOW_MS：说一声「回得慢」，并写明下面的数据是多久以前的。
  function slowNote(started) {
    if (stale || !inflight) return;
    const waited = Math.round((Date.now() - started) / 1000);
    const age = dataAt ? `下面是 ${Math.round((Date.now() - dataAt) / 1000)} 秒前读到的数据。` : '';
    notice(`<b>回得慢</b>后端还没回（已等 ${waited} 秒）。${age}`);
    slowTimer = setTimeout(() => slowNote(started), 5000);
  }
  // 断线时的样子：数字保留，但凡是「正在进行」的都改成「断线前……」，不能看起来还在跑。
  function staleView(view) {
    return {...view, overview: {...view.overview, parentRunning: false},
      plan: view.plan ? {...view.plan, items: (view.plan.items || []).map((item) => item.status === 'active' ? {...item, status: 'stale-active'} : item)} : view.plan,
      sessions: (view.sessions || []).map((s) => s.status === 'running'
        ? {...s, status: 'unknown', statusText: '断线前在奏', state: 'wait', doing: '',
          spans: (s.spans || []).map((sp) => sp.kind === 'run' ? {...sp, kind: 'wait'} : sp)} : s)};
  }
  // 有东西在跑：WATCH_MS 后主动读一次（期间来了事件、刷过了，就从那次往后算）。
  function watch(view) {
    clearTimeout(watchTimer); watchTimer = 0;
    const o = view?.overview || {};
    const busy = o.parentRunning || o.running > 0 || (view?.sessions || []).some((s) => s.status === 'running' || s.status === 'queued');
    if (busy && board()?.isOpen) watchTimer = setTimeout(() => { watchTimer = 0; refreshSoon(0); }, WATCH_MS);
  }
  function render(view) {
    const b = board();
    if (!b) return;
    if (stale) view = staleView(view);
    // 没人在做了（Metre 和子会话都不在跑），计划里那一步就不是「进行中」，是「停在这一步」。
    else if (!view.overview?.parentRunning && !(view.overview?.running > 0) && view.plan?.items)
      view = {...view, plan: {...view.plan, items: view.plan.items.map((item) => item.status === 'active' ? {...item, status: 'idle-active'} : item)}};
    const now = view.at || Date.now();
    if (stale) queueMicrotask(() => b.enableActions({}));   // 断着的时候按钮点了也没用：禁掉，免得以为点了生效
    keep(() => paint(b, view, now));
  }
  // 重画都经过面板的 keepPlace：正在看哪一块，换完还停在那一块（WebKit 换内容会把滚动区打回顶上）。
  const keep = (fn) => (typeof board()?.keepPlace === 'function' ? board().keepPlace(fn) : fn());
  function paint(b, view, now) {
    overview(view.overview, now);
    b.fill('plan', planNode(view.plan));
    // 聚焦的草稿先停在卡片里，待新行接入后再原子移回；旧浏览器只补回原节点的焦点。
    const active = document.activeElement, draft = {form: active?.closest?.('#pk-metre-board-sessions .pk-mb-msg')};
    const sessions = sessionsNode(view.sessions || [], now, draft);
    if (draft.row) draft.form.closest('#pk-metre-board-sessions').moveBefore(draft.form, null);
    b.fill('sessions', sessions); draft.row?.moveBefore(draft.form, null);
    if (draft.form && active.isConnected && document.activeElement === document.body && b.isOpen) active.focus({preventScroll: true});
    b.fill('pending', pendingNode(view.pending || []));
    b.fill('timeline', timelineNode(view.timeline || []));
    b.fill('changes', changesNode(view.changes || []));
    b.fill('runtime', runtimeNode(view.runtime || {}, view.overview));
    fillRaw(b, view);
    badge((view.pending || []).length);
  }
  function renderNoSession() {
    const b = board();
    if (!b) return;
    b.setStat('state', '还没起拍');
    for (const id of ['plan', 'sessions', 'pending', 'timeline', 'changes', 'runtime', 'raw']) {
      b.fill(id, empty('先在首页发一句话'));
    }
    b.enableActions({});
    setStale(false);
    document.querySelector('#pk-metre-board .pk-metre-board__notice')?.remove();
  }
  async function refresh() {
    pendingTimer = 0;
    if (!isMetre() || !board()?.isOpen) return;
    if (inflight) { again = true; return; }
    const key = sessionKey();
    if (!key) { renderNoSession(); void fillMemory(''); return; }
    inflight = true; lastAt = Date.now();
    const started = Date.now();
    clearTimeout(slowTimer);
    slowTimer = setTimeout(() => slowNote(started), SLOW_MS);
    try {
      const view = await rpc('pinkie.metre.board', {sessionKey: key}, RPC_MS);
      if (key !== sessionKey()) return;
      if (!view || view.ok === false) throw new Error(view?.error || 'bad');
      data = view; dataAt = Date.now();
      window.dispatchEvent(new CustomEvent('pinkie:metre-board-data'));
      setStale(false);
      render(view);
      watch(view);
      void fillMemory(key); if (!window.Pinkie?.threadEvents?.getState?.(key)?.synchronized) void window.Pinkie?.threadEvents?.sync?.(key);
    } catch (error) {
      if (key !== sessionKey()) return;
      setStale(true, /timeout/i.test(String(error?.message || error)) ? 'timeout' : connOnline() ? 'error' : 'lost');
      if (data) render(data);
      // 断着的时候每 WATCH_MS 再试一次；连上时 pinkie:sidebar-gateway-ready 会立刻补读。
      clearTimeout(watchTimer);
      watchTimer = setTimeout(() => { watchTimer = 0; refreshSoon(0); }, WATCH_MS);
    } finally {
      inflight = false;
      clearTimeout(slowTimer); slowTimer = 0;
      if (again) { again = false; refreshSoon(); }
    }
  }
  // 每秒最多一次：事件密集时合成一次，用一个一次性的定时器补上最后那次，不是轮询。
  function refreshSoon(delay) {
    if (!board()?.isOpen || pendingTimer) return;
    const wait = delay ?? Math.max(0, 1000 - (Date.now() - lastAt));
    pendingTimer = setTimeout(refresh, wait);
  }
  async function refreshBadge() {
    const key = sessionKey();
    if (!isMetre() || !key || Date.now() - badgeAt < 5000) return;
    badgeAt = Date.now();
    try { const view = await rpc('pinkie.metre.board', {sessionKey: key}); if (view?.ok !== false) { data = view; badge((view.pending || []).length); } } catch {}
  }
  window.addEventListener('pinkie:gateway-event', (event) => {
    if (!isMetre()) return;
    const name = event.detail?.event;
    const payload = event.detail?.payload || {};
    if (board()?.isOpen) { refreshSoon(); return; }
    const d = payload.data || {};
    const asked = payload.stream === 'tool' && d.phase === 'result' && String(d.name || d.toolName || '') === 'ask_user';
    const ended = payload.stream === 'lifecycle' && /^(?:end|error)$/.test(String(d.phase || ''));
    if (asked || ended || name === 'sessions.changed') void refreshBadge();
  });
  window.addEventListener('pinkie:sidebar-gateway-ready', () => { if (stale) refreshSoon(0); }); window.addEventListener('pinkie:thread-events-updated', () => { if (isMetre() && board()?.isOpen && data && !stale) render(data); }); window.addEventListener('pinkie:run-view', () => { if (!isMetre()) return; const on = connOnline(); if (stale && staleWhy === 'lost' && on) refreshSoon(0); else if (!stale && !on && board()?.isOpen) { setStale(true, 'lost'); if (data) render(data); } });   // 连接一恢复（同一份状态），断线条和「此刻」跟着重读
  window.addEventListener('pinkie:sidebar-gateway-lost', () => {
    if (!isMetre()) return;
    if (connOnline()) { clearTimeout(watchTimer); watchTimer = setTimeout(() => { watchTimer = 0; refreshSoon(0); }, 3000); return; } setStale(true, 'lost');   // 网关仓库还说连着：先不说断线，3 秒后读一次
    if (data && board()?.isOpen) render(data);
    // App 可能还有别的连接、或马上重连：3 秒后读一次，读到了就清掉断线；读不到就按看门狗每 20 秒再试。
    clearTimeout(watchTimer);
    watchTimer = setTimeout(() => { watchTimer = 0; refreshSoon(0); }, 3000);
  });
  // 打开总控台时读一次（停靠是 dock，窄窗口是 overlay）；换会话时（地址栏 session 变了）开着就重读。
  function renderLoading() {
    const b = board();
    if (!b) return;
    for (const id of ['plan', 'sessions', 'pending', 'timeline', 'changes', 'runtime', 'raw', 'memory']) b.fill(id, empty('正在读取…'));
    b.enableActions({});
    b.setStat('state', '正在读取');
    document.querySelector('#pk-metre-board .pk-metre-board__notice')?.remove();
  }
  new MutationObserver(() => {
    if (root.hasAttribute('data-metre-board')) { if (!data && !stale) renderLoading(); refreshSoon(0); }
    else { clearTimeout(watchTimer); watchTimer = 0; }
  })
    .observe(root, {attributes: true, attributeFilter: ['data-metre-board']});
  window.addEventListener('pinkie:session-selected', () => { data = null; badge(0); if (board()?.isOpen) renderLoading(); refreshSoon(0); });
  // 总控台比这份脚本先打开（启动页上就点了入口）：补上「正在读取」和第一次读数。
  if (root.hasAttribute('data-metre-board')) { renderLoading(); refreshSoon(0); }
  window.__pinkieMetreBoardData = {refresh: () => refreshSoon(0), get data() { return data; }, get stale() { return stale; }};
})();
