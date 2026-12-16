/* Metre 后台状态：连接、页面同步、排队和外部引擎均读取现有事件与接口。 */
(() => {
  'use strict';
  if (document.querySelector('.pk-metre-backstage')) return;
  const root = document.documentElement;
  const isMetre = () => root.getAttribute('data-laolao-mode') === 'metre';
  const rpc = (method, params, timeout = 8000) => typeof window.__laolaoSidebar?.gwRequest === 'function'
    ? window.__laolaoSidebar.gwRequest(method, params, timeout) : Promise.reject(new Error('offline'));
  const UNSYNC_MS = 3000, ENGINE_EVERY = 15_000;   // 两边不一致超过 3 秒才算「不同步」
  const pane = () => document.querySelector('openclaw-chat-pane');
  const runState = () => { try { return window.__pinkieRunStatus?.state || null; } catch { return null; } };
  const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]));

  // ---------- 读（纯函数：同样的输入同样的一行） ----------
  const VOICE = {run: '在跑', wait: '等你', done: '交回', fail: '失败'};
  function voiceState(s) {
    const st = String(s.state || ''), status = String(s.status || '');
    if (st === 'fail' || /fail|error|abort/.test(status)) return 'fail';
    if (st === 'run' || status === 'running') return 'run';
    if (st === 'done' || /done|complete|ok|idle|ended/.test(status)) return 'done';
    return 'wait';
  }
  // 每一格：{id, tone, full, short, title, sync?, pop?}
  function describe({conn, status, page, queue, engines, voices, since, now, aligned = false}) {
    const gw = !conn ? {tone: 'off', full: '网关 还不知道', short: '网关 —'}
      : conn.online ? {tone: 'ok', full: '网关 连着', short: '网关 连着'}
      : conn.attempt > 0 ? {tone: 'wait', full: `网关 重连中 · 第 ${conn.attempt} 次`, short: `网关 重连 ${conn.attempt}`}
      : {tone: 'fail', full: '网关 断了', short: '网关 断了'};
    const back = status == null ? null : Boolean(status.active);
    const pageText = page.writing ? '页面在出字' : page.busy ? '页面在等回复' : '页面停着';
    const backText = back == null ? '后台还没回话' : back ? '后台在跑' : '后台空闲';
    const unsynced = back != null && conn?.online !== false && back !== page.busy && since && now - since >= UNSYNC_MS;
    // 两个方向都认：后台在跑、页面停着；或者页面在等 / 在出字、后台空闲。对上了以后 2 秒里说一句「已和后台对齐」
    const run = unsynced ? {tone: 'fail', full: `不同步 · ${backText} · ${pageText}`, short: '不同步 · ' + backText, sync: true}
      : aligned ? {tone: 'ok', full: '本轮 已和后台对齐', short: '本轮 已对齐'}
      : {tone: back || page.busy ? 'run' : back == null ? 'off' : 'ok', full: `本轮 ${backText} · ${pageText}`,
        short: '本轮 ' + (back == null ? '—' : page.writing ? '出字' : back ? '在跑' : page.busy ? '等回复' : '空闲')};
    const q = {tone: queue > 0 ? 'wait' : 'off', full: `排队 ${queue}`, short: `排队 ${queue}`};
    let eng;
    if (voices.length) {
      const n = (k) => voices.filter((v) => v.tone === k).length;
      const bits = [['fail', '失败'], ['wait', '等你'], ['run', '在跑']].filter(([k]) => n(k)).slice(0, 2).map(([k, w]) => `${n(k)} ${w}`);
      eng = {tone: n('fail') ? 'fail' : n('wait') ? 'wait' : n('run') ? 'run' : 'ok', full: `引擎 ${voices.length} · ${bits.length ? bits.join(' · ') : '全部交回'}`, short: `引擎 ${voices.length}` + (bits.length ? ' · ' + (n('fail') && n('wait') ? bits.join(' · ') : bits[0]) : ''), pop: true};   // 窄的时候：失败、等你同时有就两个数都留（写全「1 失败 · 1 等你」，不缩成「败」「等」或符号：看不懂、读屏也念不对；格子放不下时省略号，悬停看全文），否则留最要紧的一项（失败 > 等你 > 在跑）
    } else eng = engines == null ? {tone: 'off', full: '引擎 还不知道', short: '引擎 —'}
      : !engines.enabled ? {tone: 'off', full: '引擎 关', short: '引擎 关'}
      : engines.running === false ? {tone: 'wait', full: '引擎 开 · 服务没在跑', short: '引擎 开'} : {tone: 'ok', full: '引擎 开', short: '引擎 开'};
    const cells = [{id: 'gw', ...gw}, {id: 'run', ...run}, {id: 'queue', ...q}, {id: 'eng', ...eng}];
    for (const c of cells) c.title = c.full;
    return {cells, unsynced, voices};
  }
  // 摘要只取最高优先级；连接未知时不能冒充正常。
  function summary({conn, cells, unsynced, voices}) {
    const gw = cells.find((c) => c.id === 'gw'), queue = cells.find((c) => c.id === 'queue');
    if (conn?.online === false) return {tone: gw.tone, text: gw.short};
    if (unsynced) return {tone: 'fail', text: '不同步 · 同步'};
    for (const [tone, label] of [['fail', '失败'], ['wait', '等你']]) {
      const count = voices.filter((v) => v.tone === tone).length;
      if (count) return {tone, text: `引擎 ${count} ${label}`};
    }
    if (queue.tone === 'wait') return {tone: 'wait', text: queue.short};
    const running = voices.filter((v) => v.tone === 'run').length;
    if (running) return {tone: 'run', text: `引擎 ${running} 在跑`};
    return {tone: conn?.online ? 'ok' : 'off', text: ''};
  }
  const chip = (c) => `<div class="pk-bs__seg" data-seg="${c.id}" data-tone="${c.tone}" title="${esc(c.title)}"><i aria-hidden="true"></i><span>${esc(c.full)}</span>${c.sync ? `<button type="button" class="pk-bs__sync"${syncing ? ' disabled' : ''}>${syncing ? '\u540c\u6b65\u4e2d' : '\u540c\u6b65'}</button>` : ''}</div>`;
  let band = null, sig = '', since = 0, lastPair = '', engines = null, enginesAt = 0, syncing = false, known = null, knownFor = '', askedAt = 0;
  let view = null, pop = null, recheck = 0, alignedUntil = 0, shownUnsync = false;
  function build() {
    band = document.createElement('button'); band.type = 'button'; band.className = 'pk-metre-backstage';
    band.setAttribute('aria-label', '\u540e\u53f0\u72b6\u6001'); band.setAttribute('aria-haspopup', 'dialog'); band.setAttribute('aria-expanded', 'false');
    band.addEventListener('click', () => pop ? closePop() : togglePop());
  }
  function place() {
    const controls = document.querySelector('.chat-main .agent-chat__composer-controls');
    if (!controls) return false;
    if (band.parentElement !== controls) controls.append(band);
    return true;
  }
  function render(force) {
    if (!isMetre()) { if (band) band.hidden = true; root.removeAttribute('data-metre-bs'); closePop(); return; }
    const rs = runState(), p = pane(), st = p?.state || {};
    const page = {busy: Boolean(st.chatRunId || st.chatSending || st.chatStream), writing: Boolean(st.chatStream)};
    const now = Date.now();
    // 后台的回话：run-status 只在一轮在跑时每 3 秒问一次，空闲时那份会过期。记住最近一次的回话；过期了、或者两边对不上，
    // 就请 run-status 用它自己的那条路（pinkie.run.status）再问一次，最多 3 秒一次——不另起定时器。
    if (rs?.key !== knownFor) { knownFor = rs?.key || ''; known = null; }
    if (rs?.status) known = rs.status;
    if ((!rs?.status || Boolean(known?.active) !== page.busy) && rs?.conn?.online !== false && now - askedAt > 3000) { askedAt = now; void window.__pinkieRunStatus?.refresh?.(); }
    // 后台在不在跑：pinkie.run.status 说的，或者 run-status 从网关事件里看到这一轮开始了（事件也是后台发的）
    const status = known || rs?.live?.active ? {...(known || {}), active: Boolean(known?.active || rs?.live?.active)} : null;
    const pair = `${status == null ? '?' : status.active}|${page.busy}`;
    if (pair !== lastPair) {
      const was = since;
      lastPair = pair; since = status != null && status.active !== page.busy ? now : 0;
      if (!since && was && (shownUnsync || now - was >= 1000)) alignedUntil = now + 2000;   // 刚对上（页面自己被清掉、或者点了同步）：说一声，停 2 秒
      if (since) shownUnsync = false;
    }
    // 两边对不上、或者正在说「已对齐」时，半秒后再看一次（一次性的 setTimeout，对上了、说完了就不再排）
    clearTimeout(recheck); recheck = since || alignedUntil > now ? setTimeout(render, Math.max(20, Math.min(500, since && now - since < UNSYNC_MS ? since + UNSYNC_MS - now + 5 : 500, alignedUntil > now ? alignedUntil - now + 5 : 500))) : 0;
    if (now - enginesAt > ENGINE_EVERY) { enginesAt = now; rpc('pinkie.engines.status', {}, 8000).then((v) => { engines = v && typeof v === 'object' ? v : null; sig = ''; render(); }).catch(() => {}); }
    const board = window.__pinkieMetreBoardData?.data;
    const voices = (board?.sessions || []).filter((s) => s && s.external).map((s) => ({key: s.key, name: String(s.engineName || s.title || s.label || '引擎').slice(0, 18), tone: voiceState(s)}));
    view = describe({conn: rs?.conn || null, status, page, queue: Array.isArray(st.chatQueue) ? st.chatQueue.length : 0, engines, voices, since, now, aligned: alignedUntil > now});
    if (view.unsynced) shownUnsync = true;
    if (!band) build();
    const shown = place();
    band.hidden = !shown;
    if (!shown) { closePop(); return; }
    const state = summary({conn: rs?.conn || null, ...view});
    const next = JSON.stringify([state, view.cells, syncing]);
    if (next !== sig || force) {
      sig = next; band.dataset.tone = state.tone;
      band.innerHTML = `<i aria-hidden="true"></i><span>${esc(state.text)}</span>`;
      band.title = state.text || (state.tone === 'ok' ? '\u540e\u53f0\u6b63\u5e38' : '\u540e\u53f0\u72b6\u6001\u672a\u77e5'); band.setAttribute('aria-label', `后台状态：${band.title}`);
    }
    if (pop) fillPop();
  }
  function togglePop() {
    pop = document.createElement('div'); pop.className = 'pk-bs__pop';
    pop.setAttribute('role', 'dialog'); pop.setAttribute('aria-label', '\u540e\u53f0\u72b6\u6001\u660e\u7ec6');
    pop.addEventListener('click', (event) => { if (event.target.closest('.pk-bs__sync')) void resync(); });
    document.body.append(pop); band.setAttribute('aria-expanded', 'true'); fillPop();
  }
  function closePop() { pop?.remove(); pop = null; band?.setAttribute('aria-expanded', 'false'); }
  function fillPop() {
    if (!band?.isConnected || !band.getClientRects().length || !view) { closePop(); return; }
    pop.innerHTML = view.cells.map(chip).join('') + view.voices.map((v) => `<div class="pk-bs__seg" data-tone="${v.tone === 'done' ? 'ok' : v.tone}"><i aria-hidden="true"></i><span>${esc(v.name)} ${VOICE[v.tone]}</span></div>`).join('');
    const r = band.getBoundingClientRect(), w = pop.getBoundingClientRect().width;
    Object.assign(pop.style, {left: Math.round(Math.max(8, Math.min(r.right - w, window.innerWidth - w - 8))) + 'px', bottom: Math.round(window.innerHeight - r.top + 6) + 'px'});
  }
  document.addEventListener('pointerdown', (e) => { if (pop && !pop.contains(e.target) && !band?.contains(e.target)) closePop(); }, true);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && pop) { closePop(); band?.focus(); } });

  // 「同步」：重新问后台，后台停了就清掉页面上残留的「在跑」，再重拉 chat.history 对齐
  async function resync() {
    if (syncing) return;
    syncing = true; sig = ''; render();
    try {
      await window.__pinkieRunStatus?.refresh?.();
      const rs = runState(), p = pane(), key = rs?.key || p?.state?.sessionKey;
      if (p?.state && rs?.status && !rs.status.active) { p.state.chatRunId = null; p.state.chatStream = null; p.state.chatSending = false; }
      if (p && key) {
        if (typeof window.__pinkieMessageActions?.reloadHistory === 'function') await window.__pinkieMessageActions.reloadHistory(p, key);
        else { const r = await rpc('chat.history', {sessionKey: key, limit: 200}, 20_000); if (Array.isArray(r?.messages)) { p.state.chatMessages = r.messages; p.requestUpdate?.(); } }
        p.requestUpdate?.();
      }
    } catch {} finally { syncing = false; lastPair = ''; sig = ''; render(); }
  }

  window.addEventListener('pinkie:run-view', render);
  window.addEventListener('pinkie:metre-board-data', () => { if (Date.now() - enginesAt > 3000) enginesAt = 0; render(); });   // 总谱刷新了（引擎声部可能变了）：引擎开关也重新问一次，最多 3 秒一次
  for (const name of ['pinkie:sidebar-gateway-lost', 'pinkie:sidebar-gateway-ready']) window.addEventListener(name, () => render());
  window.addEventListener('laolao:modechange', () => { sig = ''; render(); });
  window.addEventListener('pinkie:session-selected', () => { lastPair = ''; sig = ''; enginesAt = 0; closePop(); render(); });
  window.addEventListener('resize', () => { if (band) render(true); });
  for (const name of ['pinkie:metre-board-open', 'pinkie:metre-board-closed']) window.addEventListener(name, () => render(true));   // 总谱开 / 关（laolao-metre-board.js 发）
  window.PinkieMetreBackstage = Object.freeze({describe, summary, voiceState, render: () => render(true)});
})();
