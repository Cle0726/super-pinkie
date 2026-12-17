(() => {
  'use strict';
  // UI copy only. Nothing in this table is added to chat history or a prompt.
  const lines = Object.freeze({
    chat: {
      morning: ['晨光刚落上窗台，早安', '新的一天还没写下一个字，想从哪句聊起？', '早安，咖啡的香气和碧琪，都已经在了'],
      noon: ['日头正高，影子缩成小小一团，歇一会儿吧', '午间的风走得很慢，适合说些不着急的话', '吃过饭了吗？这一刻留给闲聊就好'],
      afternoon: ['阳光斜进来一半，刚好够聊完一壶茶', '下午的时光有点黏，碧琪陪你慢慢把它搅开', '窗外的云走得很慢，你也不必着急'],
      evening: ['天色一点点暗下来，今天的事，说给碧琪听听？', '灯亮起来了，辛苦了一整天', '晚风把白天吹远了，现在只剩你和碧琪'],
      night: ['夜深了，连星星都放轻了声音，你还醒着吗？', '这么静的夜，适合说些白天说不出口的话', '月亮在值夜班，碧琪也在，想聊点什么？'],
    },
    project: {
      morning: ['早，晨光正好，今天先把哪块砖砌上？', '图纸已经铺开，你一句话，碧琪就动手', '清早的头脑最锋利，开工吧'],
      noon: ['日到中天，进度也该过半了，想让碧琪盯哪一处？', '先去吃饭吧，键盘交给碧琪守着'],
      afternoon: ['下午的光很稳，正适合把最难啃的那块啃下来', '趁这段安静，把卡住的地方理一理？'],
      evening: ['夕阳落进进度表里，今天要收哪几个尾？', '灯下的活儿最见功夫，剩下的交给碧琪'],
      night: ['夜深了，你还在，那碧琪也在', '整座城都睡了，只有你的项目还亮着灯'],
    },
    thinking: {
      morning: ['清晨的念头最干净，趁它还没被日子揉皱', '早安，今天的第一个想法，想安放在哪里？'],
      noon: ['正午没有影子，想法也最透明，说来听听？', '一边发呆一边想事，是午间最好的奢侈'],
      afternoon: ['云在天上慢慢改着形状，你的想法也可以', '下午适合把一个念头翻过来，看看它的背面'],
      evening: ['黄昏是白天和夜晚之间的缝，好想法常从那里漏出来', '天暗下来，脑子反倒亮了，在想什么呢？'],
      night: ['深夜的灵感像萤火，趁它还亮着说给碧琪', '睡不着的夜里，想法会自己长出翅膀'],
    },
    learning: {
      morning: ['晨读的声音最好听，翻开今天的第一页吧', '早安，脑子像刚擦净的黑板，正好写点新东西', '晨光正好，要开始今天的学习了吗？'],
      noon: ['吃饱了，要不要把上午学的在心里过一遍？', '午睡之前，想温习哪一节？'],
      afternoon: ['下午适合做题，一道一道，像踩着台阶往上走', '上次停下的地方，碧琪还替你夹着书签呢'],
      evening: ['灯下读书，是一天里最安静的事，今天学到哪儿了？', '白天学过的东西，正等着你在晚上再看它一眼'],
      night: ['夜深了，还在学呀，碧琪陪着，可别熬太晚', '把今天学的轻轻合上吧，明天它会比今天更牢'],
    },
    unrestricted: {
      morning: ['早上好！现在可以畅所欲言啦～', '早安，今天这里没有门，也没有锁'],
      noon: ['正午的光照到每个角落，这里也没有什么要藏的'],
      afternoon: ['下午好，话想怎么说就怎么说，碧琪都接得住'],
      evening: ['天黑了，规矩也下班了，想聊点什么？'],
      night: ['夜深啦，这会儿最适合说真心话', '深夜里没有旁人，只有你和碧琪'],
    },
  });
  const timeBucket = (date = new Date()) => {
    const hour = date.getHours();
    return hour >= 5 && hour < 11 ? 'morning' : hour < 13 && hour >= 11 ? 'noon'
      : hour >= 13 && hour < 18 ? 'afternoon' : hour >= 18 && hour < 23 ? 'evening' : 'night';
  };
  // 节日 / 放假当天：每个模式一句节日问候，{f} 换成节日名。当天第一次打开就是它，之后它被选中的机会是普通问候的 3 倍。
  const festivalLines = Object.freeze({
    chat: '今天是{f}，忙完这一段，留一点时间给自己和身边的人',
    project: '今天是{f}，活儿挑最要紧的做，剩下的留给明天',
    thinking: '今天是{f}，节日里冒出来的念头，也值得好好记下',
    learning: '今天是{f}，学一会儿，就去好好过节吧',
    unrestricted: '今天是{f}，想聊什么都行，碧琪陪你过',
  });
  const FESTIVAL_WEIGHT = 3;
  const greeting = (mode, date = new Date(), random = Math.random, cache = new Map(), festival = null) => {
    const selected = Object.hasOwn(lines, mode) ? mode : 'chat';
    const bucket = timeBucket(date), name = festival?.name || '';
    const key = `${selected}:${bucket}:${name}`;
    if (!cache.has(key)) {
      const choices = lines[selected][bucket];
      const special = name ? festivalLines[selected].replace('{f}', name) : '';
      if (special && festival.first) cache.set(key, special);
      else {
        const total = choices.length + (special ? FESTIVAL_WEIGHT : 0);
        const roll = Math.max(0, Math.min(total - 0.001, random() * total));
        cache.set(key, roll >= choices.length ? special : choices[Math.floor(roll)]);
      }
    }
    return cache.get(key);
  };
  window.PinkieStartupHomeData = Object.freeze({lines, festivalLines, timeBucket, greeting});
  if (window.__laolaoStartupHome) return;

  const root = document.documentElement;
  const onceKey = 'laolao:startup-home-seen';
  const url = new URL(window.location.href);
  let seen = false, switching = false;
  try {
    seen = sessionStorage.getItem(onceKey) === '1';
    switching = sessionStorage.getItem('laolao:skip-entry-splash') === '1'
      || Boolean(sessionStorage.getItem('laolao:mode-handoff'));
    sessionStorage.setItem(onceKey, '1');
  } catch { /* Navigation type still protects refresh when storage is disabled. */ }
  const navType = window.performance?.getEntriesByType?.('navigation')?.[0]?.type;
  const docked = () => new URL(window.location.href).searchParams.get('laolao-dock') === '1'
    || root.getAttribute('data-laolao-workspace-dock') === '1';
  // Cold launch shows the home once per window. A mode switch shows the new
  // mode's home too (in-page below; the rare reload fallback lands here).
  let active = /^\/chat\/?$/.test(url.pathname) && !docked()
    && (switching || (!seen && !['reload', 'back_forward'].includes(navType)));
  // This script runs in the head, before the native module can paint history.
  if (active) root.setAttribute('data-laolao-startup-home', '1');
  // Read the clock at each mount: a mode switch hours later gets that hour's line.
  const clock = () => typeof window.__laolaoStartupHomeClock === 'function'
    ? window.__laolaoStartupHomeClock() : new Date();
  const random = window.__laolaoStartupHomeRandom || Math.random;
  const greetingCache = new Map();
  const agentFor = mode => mode === 'chat' ? 'main' : mode;
  // Metre 没有自己的问候语（首页用引导语），但它是一个真的模式：会话在 agent:metre: 下面。
  // 以前这里只认有问候语的模式，Metre 被当成唠嗑，首页发第一句话时一直等一个 agent:main: 的会话，25 秒后失败。
  const knownMode = value => Object.hasOwn(lines, value) || value === 'metre';
  const mode = () => {
    const selected = root.getAttribute('data-laolao-mode');
    if (knownMode(selected)) return selected;
    const session = new URL(window.location.href).searchParams.get('session') || '';
    const agent = /^agent:([^:]+):/.exec(session)?.[1];
    return agent === 'main' ? 'chat' : knownMode(agent) ? agent : 'chat';
  };
  const sessionKey = () => new URL(window.location.href).searchParams.get('session') || '';
  const notify = message => {
    if (typeof window.__laolaoToast === 'function') window.__laolaoToast(message);
    else window.dispatchEvent(new CustomEvent('laolao:toast', {detail: {message}}));
  };
  let busy = false, ready = false, operation = 0, observer, revealObserver, scheduled = false;
  let sendingNative = false, creatingNative = false, handedOff = false;
  let expectedModeSession = '', pendingDraft = null, nativeRequest = null;
  const previous = new Map();
  const remember = () => {
    const selected = mode(), key = sessionKey();
    if (key.startsWith(`agent:${agentFor(selected)}:`)) previous.set(selected, key);
  };
  remember();
  // 「继续之前的工作」: the mode's most recent conversations, newest first.
  const recent = new Map(), loadingRecent = new Set(), recentFocus = new WeakMap();
  const sessionTitle = item => {
    const values = [item.label, item.derivedTitle, item.title, item.displayName, item.name];
    const found = values.find(value => typeof value === 'string' && value.trim() && !/^agent:/.test(value.trim())
      && !/^(?:(?:.+?)\s*·\s*)?(?:新会话(?:\s*\d+)?|会话\s*\d+)$/.test(value.trim()));
    return found ? found.trim() : (String(item.key || '').endsWith(':main') ? '主会话' : '');
  };
  const requestRecent = selected => {
    if (recent.has(selected) || loadingRecent.has(selected) || typeof window.__laolaoSidebar?.gwRequest !== 'function') return;
    loadingRecent.add(selected);
    const agent = agentFor(selected);
    window.__laolaoSidebar.gwRequest('sessions.list', {agentId: agent, includeDerivedTitles: true, limit: 60})
      .then(result => {
        const rows = (result?.sessions || [])
          .filter(item => item.key?.startsWith(`agent:${agent}:`) && !item.key.includes(':subagent:') && !item.archived)
          .map(item => ({key: item.key, title: sessionTitle(item), at: Number(item.updatedAt) || 0}))
          .filter(item => item.title && item.key !== draft?.key)
          .sort((x, y) => y.at - x.at).slice(0, 4);
        recent.set(selected, rows);
        schedule();
      }).catch(() => { recent.set(selected, []); const at = document.activeElement, held = recentFocus.get(at); if (held?.list === at && held.mode === selected) recentFocus.delete(at); })
      .finally(() => loadingRecent.delete(selected));
  };
  // 今天的节日（pinkie.metre.today：纯计算、不联网）。按日期记在本机，下次打开不用等网关。
  const dayOf = date => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  const FESTIVAL_KEY = 'laolao:startup-home-festival';
  let festivalDay = null, loadingFestival = false;
  try { festivalDay = JSON.parse(localStorage.getItem(FESTIVAL_KEY) || 'null'); } catch { festivalDay = null; }
  const todayFestival = () => {
    const day = dayOf(clock());
    if (!festivalDay || festivalDay.day !== day || !festivalDay.name) return null;
    return {name: festivalDay.name, first: !festivalDay.greeted};
  };
  const markFestivalGreeted = () => {
    if (!festivalDay || festivalDay.greeted) return;
    festivalDay = {...festivalDay, greeted: true};
    try { localStorage.setItem(FESTIVAL_KEY, JSON.stringify(festivalDay)); } catch { /* 只影响「当天第一句」 */ }
  };
  const requestFestival = () => {
    const day = dayOf(clock());
    if ((festivalDay && festivalDay.day === day) || loadingFestival || typeof window.__laolaoSidebar?.gwRequest !== 'function') return;
    loadingFestival = true;
    window.__laolaoSidebar.gwRequest('pinkie.metre.today', {date: day})
      .then(result => {
        const list = result?.festivals || [];
        const pick = list.find(item => item.kind === 'big' || item.kind === 'term') || list[0];
        festivalDay = {day, name: pick?.name || result?.holiday || '', greeted: false};
        try { localStorage.setItem(FESTIVAL_KEY, JSON.stringify(festivalDay)); } catch { /* 下次再问 */ }
        if (festivalDay.name) schedule();
      }).catch(() => { /* 没数据就照常问候 */ })
      .finally(() => { loadingFestival = false; });
  };
  const when = at => {
    if (!at) return '';
    const date = new Date(at), now = new Date();
    const day = d => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    const diff = Math.round((day(now) - day(date)) / 86400000);
    return diff <= 0 ? '今天' : diff === 1 ? '昨天' : `${date.getMonth() + 1}月${date.getDate()}日`;
  };
  const MODE_NAMES = {chat: '唠嗑模式', project: '项目模式', thinking: '想法模式', learning: '学习模式', unrestricted: '无限制模式'};
  const setDraft = (input, text) => {
    if (!input) return false;
    const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement?.prototype || {}, 'value')?.set;
    if (setter) setter.call(input, text); else input.value = text;
    input.dispatchEvent(new Event('input', {bubbles: true, composed: true}));
    return true;
  };
  const activePane = (key = sessionKey()) => {
    const panes = Array.from(document.querySelectorAll('openclaw-chat-pane'));
    const matching = panes.filter(pane => pane.state?.sessionKey === key);
    return matching.find(pane => pane.active === true) || matching[0]
      || panes.find(pane => pane.active === true) || panes[0] || null;
  };
  const currentInput = (pane = activePane()) => pane?.querySelector('.agent-chat__composer-combobox textarea');
  // 输入框空着时，原生的那颗按钮是语音（--voice），填字后重绘才变成发送；只认真正的发送按钮。
  const NOT_SEND = ['chat-send-btn--stop', 'chat-send-btn--voice', 'chat-send-btn--laolao-dictation', 'chat-send-btn--queue'];
  const isSendButton = node => Boolean(node?.classList?.contains('chat-send-btn') && !NOT_SEND.some(name => node.classList.contains(name)));
  const sendButton = pane => Array.from(pane?.querySelectorAll('.chat-send-btn') || []).find(isSendButton) || null;
  const paneReady = (pane, key) => {
    const state = pane?.state;
    const page = pane?.closest?.('openclaw-chat-page')
      || Array.from(document.querySelectorAll('openclaw-chat-page')).find(page => page.data?.sessionKey === key)
      || document.querySelector('openclaw-chat-page');
    const pageKey = page?.data?.sessionKey;
    return activePane(key) === pane && state?.sessionKey === key
      && (!pageKey || pageKey === key) && !state.chatLoading && !state.chatSending && !state.chatRunId
      && (!state.chatMessages || state.chatMessages.length === 0);
  };
  const releaseDraft = () => {
    if (!pendingDraft) return;
    const input = currentInput();
    if (input) { input.readOnly = false; setDraft(input, pendingDraft.text); }
    pendingDraft.input.readOnly = false;
    pendingDraft = null;
  };
  // 首页的输入框挂在一个「空白新会话」上，而不是上一个会话上。
  //
  // 原来首页借用的是这个模式上次的会话：模型、思考强度、上下文占用显示的都是那个旧会话的，
  // 在首页选的模型也是改在旧会话上；发送时才临时新建会话再跳过去，新会话又回到默认模型。
  // 现在进首页就备好一个还没发过消息的会话（有现成的空白会话就用现成的，没有才新建），
  // 输入框下面那一排因此就是新会话自己的状态，选什么就是什么，发送也不用再建、再跳。
  // 这个会话发出第一句话之前不进侧栏（laolao-session-list.js），也不出现在「继续之前的工作」里。
  let draft = null; // {mode, key, state: 'pending' | 'ready' | 'failed', promise}
  const BLANK_LABEL = /^(?:新会话(?:\s*\d+)?|New session(?:\s*\d+)?)$/i;
  const blankSession = (item, agent) => typeof item?.key === 'string' && item.key.startsWith(`agent:${agent}:dashboard:`)
    && !item.archived && !item.hasActiveRun && !item.lastMessagePreview && !item.parentSessionKey && !item.spawnedBy
    && BLANK_LABEL.test(String(item.label || '').trim());
  // 模式转场从「开始」到「结束」之间地址栏和模式标记会先后变化，这段时间一律不备、不换会话。
  let switchingSince = 0;
  const transitioning = () => (switchingSince && Date.now() - switchingSince < 45000)
    || root.hasAttribute('data-laolao-mode-pending') || Boolean(document.querySelector('.laolao-mode-transition'));
  const draftLive = () => Boolean(draft && draft.state === 'ready' && draft.mode === mode() && sessionKey() === draft.key);
  const pause = milliseconds => new Promise(resolve => window.setTimeout(resolve, milliseconds));
  async function findOrCreateBlank(selected) {
    const api = window.__laolaoSidebar, agent = agentFor(selected);
    const listed = await api.gwRequest('sessions.list', {agentId: agent, includeLastMessage: true, limit: 200}, 15000);
    const blanks = (listed?.sessions || []).filter(item => blankSession(item, agent))
      .sort((x, y) => (Number(y.updatedAt) || 0) - (Number(x.updatedAt) || 0)).slice(0, 2);
    for (const item of blanks) {
      // 列表里的摘要只是提示，以会话记录为准：真的一条消息都没有才拿来用。
      try {
        const history = await api.gwRequest('chat.history', {sessionKey: item.key, limit: 1}, 8000);
        if (!(history?.messages || []).length) return item.key;
      } catch { /* 读不到就不用它。 */ }
    }
    const key = await api.createSession({quiet: true, stay: true});
    if (!key) throw new Error('新会话没有建起来');
    return key;
  }
  async function adoptDraft(entry) {
    const current = () => active && draft === entry && mode() === entry.mode;
    // 模式转场还在进行时不换会话：转场自己要落到那个模式的会话上，抢在它前面会打架。
    for (let waited = 0; current() && transitioning() && waited < 40000; waited += 80) await pause(80);
    if (!current()) return false;
    if (sessionKey() !== entry.key) {
      const before = activePane(), input = currentInput(before);
      // 用户已经在首页打了字（不是旧会话自己存着的草稿）：带到新会话里，旧会话不留。
      const typed = input && input.value !== entry.initialText ? input.value : '';
      const files = typed && Array.isArray(before?.state?.chatAttachments) && before.state.chatAttachments.length
        ? [...before.state.chatAttachments] : null;
      if (typed) setDraft(input, entry.initialText || '');
      window.__laolaoSidebar.navigateSession(entry.key);
      let pane = null;
      for (let waited = 0; current() && waited < 20000; waited += 40) {
        const live = activePane(entry.key);
        if (sessionKey() === entry.key && paneReady(live, entry.key) && currentInput(live)) { pane = live; break; }
        await pause(40);
      }
      if (!current()) return false;
      if (!pane) throw new Error('新会话没有打开');
      if (typed && !currentInput(pane).value) setDraft(currentInput(pane), typed);
      if (files) { pane.state.chatAttachments = files; pane.requestUpdate?.(); }
    }
    return true;
  }
  function ensureDraft() {
    if (!active || busy || handedOff || docked() || transitioning()) return;
    const selected = mode(), api = window.__laolaoSidebar;
    if (draft && draft.mode === selected) return;
    if (typeof api?.gwRequest !== 'function' || typeof api.createSession !== 'function' || typeof api.navigateSession !== 'function') return;
    // 地址栏还停在别的模式（转场刚开始）时先不动，等它落到这个模式再备。
    if (!sessionKey().startsWith(`agent:${agentFor(selected)}:`) || api.mode && api.mode !== selected) return;
    const entry = {mode: selected, key: '', state: 'pending', promise: null, initialText: currentInput()?.value || ''};
    draft = entry;
    entry.promise = (async () => {
      entry.key = await findOrCreateBlank(selected);
      if (!(await adoptDraft(entry))) return false;
      entry.state = 'ready';
      recent.delete(selected); schedule();
      return true;
    })().catch(() => {
      // 备不出来（网关还没连上、建会话失败）：首页照常可用，发送时退回「先建会话再发」的老办法。
      if (draft === entry) entry.state = 'failed';
      return false;
    });
  }
  // 老办法（发送时才新建会话）用的：把首页上看到的模型和思考强度带到刚建的会话里，
  // 不然用户在首页选好的模型，一发送就变回默认。
  async function carrySettings(from, to, selected) {
    if (!from || !to || from === to) return;
    try {
      for (const prefix of ['pinkie:effort-choice:v1:', 'laolao:reasoning-enhance:v1:', 'laolao:deep-think-tier:']) {
        const value = localStorage.getItem(prefix + from);
        if (value !== null) localStorage.setItem(prefix + to, value);
      }
    } catch { /* 存不了就只带后端那一份。 */ }
    try {
      const api = window.__laolaoSidebar, agent = agentFor(selected);
      const listed = await api.gwRequest('sessions.list', {agentId: agent, limit: 1000}, 15000);
      const row = (listed?.sessions || []).find(item => item.key === from);
      const patch = {};
      if (row?.model) patch.model = (row.modelProvider ? row.modelProvider + '/' : '') + row.model;
      if (row?.thinkingLevel) patch.thinkingLevel = row.thinkingLevel;
      if (Object.keys(patch).length) await api.gwRequest('sessions.patch', {key: to, agentId: agent, ...patch}, 15000);
    } catch { /* 带不过去时新会话用默认模型，消息照发。 */ }
    if (selected === 'metre') {
      const rpc = window.__laolaoSidebar.gwRequest;
      const prefs = await rpc('pinkie.session.prefs.get', {key: from}, 8000);
      if (!prefs?.ok || !['dispatch', 'solo'].includes(prefs.dispatch)) throw new Error('没能读取 Baton / Virtuoso，原文已保留。');
      const saved = await rpc('pinkie.session.prefs.set', {key: to, dispatch: prefs.dispatch}, 8000);
      if (!saved?.ok || saved.dispatch !== prefs.dispatch) throw new Error('没能保存 Baton / Virtuoso，原文已保留。');
    }
  }
  const leave = () => {
    if (!active) return;
    active = false; busy = false; handedOff = false; operation++; nativeRequest = null; draft = null;
    releaseDraft();
    root.removeAttribute('data-laolao-startup-home');
    root.removeAttribute('data-laolao-startup-ready');
    root.removeAttribute('data-laolao-startup-reveal');
    root.removeAttribute('data-laolao-startup-busy');
    document.querySelectorAll('.laolao-startup-home, .laolao-startup-home__recent').forEach(node => node.remove());
    observer?.disconnect();
    revealObserver?.disconnect();
  };
  const openSession = key => {
    leave();
    if (!key || sessionKey() === key) return;
    if (typeof window.__laolaoSidebar?.navigateSession === 'function') { window.__laolaoSidebar.navigateSession(key); return; }
    const row = Array.from(document.querySelectorAll('.shell-nav a[href*="session="]'))
      .find(item => new URL(item.href, window.location.href).searchParams.get('session') === key);
    if (row) row.click();
  };
  const chatGlyph = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 6.5A2.5 2.5 0 0 1 7.5 4h9A2.5 2.5 0 0 1 19 6.5v6a2.5 2.5 0 0 1-2.5 2.5H11l-4 3.5V15h0.5A2.5 2.5 0 0 1 5 12.5Z"/></svg>';
  const mount = () => {
    if (!active || handedOff) return;
    if (root.getAttribute('data-laolao-workspace-dock') === '1') { leave(); return; }
    const main = document.querySelector('.chat-main');
    if (!main) return;
    let home = main.querySelector('.laolao-startup-home');
    if (!home) {
      home = document.createElement('section');
      home.className = 'laolao-startup-home';
      const welcome = document.createElement('div');
      welcome.className = 'agent-chat__welcome';
      welcome.setAttribute('data-laolao-minimal-welcome', '1');
      const text = document.createElement('h2');
      text.className = 'laolao-startup-home__greeting';
      welcome.append(text);
      home.append(welcome);
      main.insertBefore(home, main.firstChild);
    }
    const homeLabel = root.getAttribute('data-laolao-mode') === 'metre' ? '首页' : '碧琪的首页';
    if (home.getAttribute('aria-label') !== homeLabel) home.setAttribute('aria-label', homeLabel);
    const selected = mode(), text = home.querySelector('h2');
    requestFestival();
    const festival = selected === 'metre' ? null : todayFestival();
    const line = greeting(selected, clock(), random, greetingCache, festival);
    if (festival && line.startsWith(`今天是${festival.name}`)) markFestivalGreeted();
    if (text.textContent !== line) text.textContent = line;
    let list = Array.from(main.children).find(node => node.classList?.contains('laolao-startup-home__recent'));
    if (!list) {
      list = Object.assign(document.createElement('section'), {className: 'laolao-startup-home__recent'});
      list.setAttribute('aria-label', '继续之前的工作'); main.append(list);
      list.onblur = () => { recentFocus.delete(list); list.removeAttribute('tabindex'); };
      list.onkeydown = event => { if (event.target === list && ['Escape', 'Tab'].includes(event.key)) recentFocus.delete(list); };
    }
    requestRecent(selected); ensureDraft();
    const rows = recent.get(selected) || [], route = window.location.href, signature = JSON.stringify([selected, busy, rows]);
    if (recent.has(selected) && !rows.length) recentFocus.delete(list);
    if (list.dataset.signature !== signature) {
      list.dataset.signature = signature;
      const held = recentFocus.get(document.activeElement);
      // Park focus on the same recent section, not on a stale (still clickable) row.
      const owned = held?.list === list && held.mode === selected && held.route === route && !busy && selected !== 'metre';
      if (owned) { list.tabIndex = -1; list.focus({preventScroll: true}); if (document.activeElement !== list) list.removeAttribute('tabindex'); }
      const claim = owned && document.activeElement === list ? held : null;
      if (claim && !recent.has(selected)) recentFocus.set(list, claim); else recentFocus.delete(list);
      let restore = null; list.replaceChildren();
      if (rows.length) {
        const node = (tag, props) => Object.assign(document.createElement(tag), props), span = (kind, props) => node('span', {className: 'laolao-startup-home__' + kind, ...props});
        list.append(node('h3', {textContent: '继续之前的工作'}));
        for (const item of rows) {
          const entry = node('button', {type: 'button', className: 'laolao-startup-home__item', disabled: busy, title: item.title});
          const icon = span('icon', {innerHTML: chatGlyph}), body = span('item-body');
          const name = span('item-title', {textContent: item.title}), meta = span('item-meta');
          // 模式名单独包一层：Metre 的首页不写碧琪的模式名（laolao-metre-skin.css 把这一层藏掉），只留时间。
          const stamp = when(item.at), modeName = MODE_NAMES[selected];
          if (modeName) meta.append(span('item-mode', {textContent: stamp ? modeName + ' · ' : modeName}));
          if (stamp) meta.append(stamp); body.append(name, meta); entry.append(icon, body); list.append(entry);
          entry.addEventListener('click', () => openSession(item.key));
          if (selected !== 'metre') entry.onfocus = () => recentFocus.set(entry, {list, mode: selected, route: window.location.href, key: item.key});
          if (claim?.key === item.key) restore = entry;
        }
      }
      if (document.activeElement === list) restore?.focus({preventScroll: true});
    }
    if (ready) root.setAttribute('data-laolao-startup-ready', '1');
  };
  function schedule() {
    if (!active || scheduled) return;
    scheduled = true;
    window.requestAnimationFrame(() => { scheduled = false; mount(); });
  }
  const waitFor = async (predicate, token, milliseconds, message = '会话暂时没有准备好，原文已保留，请再试一次。') => {
    const deadline = Date.now() + milliseconds;
    while (active && token === operation && Date.now() < deadline) {
      const value = predicate(); if (value) return value;
      await new Promise(resolve => window.setTimeout(resolve, 40));
    }
    throw new Error(message);
  };
  const ownsNativeRequest = request => nativeRequest === request && active && busy
    && operation === request.token && mode() === request.mode && sessionKey() === request.key
    && activePane(request.key) === request.pane && request.pane.state?.sessionKey === request.key;
  // The existing tier / WebGPT interceptors own asynchronous preparation.
  // Give their replay a scoped lease; never keep the window capture bypass
  // open while waiting, and never send a retired operation into another pane.
  const delegateNativeSend = (button, prepare) => {
    const request = nativeRequest;
    if (!request || request.button !== button || !ownsNativeRequest(request)) return false;
    const isCurrent = () => ownsNativeRequest(request);
    const replay = () => {
      if (!isCurrent() || !paneReady(request.pane, request.key)
          || currentInput(request.pane)?.value !== request.text || button.disabled || !button.isConnected) return false;
      const target = sendButton(request.pane) || button;
      if (target.disabled) return false;
      const previousBypass = sendingNative;
      sendingNative = true;
      try { target.click(); } finally { sendingNative = previousBypass; }
      return true;
    };
    request.preparations.push(Promise.resolve().then(() => isCurrent()
      ? prepare(replay, isCurrent, {text: request.text, input: request.input}) : {status: 'cancelled'}));
    return true;
  };
  // 只撤掉首页的画面，不结束这一单：active / busy / operation 保持不变，
  // 正在准备的发送仍认得自己的会话；完成或出错时由 leave() 收尾。
  const handOff = () => {
    if (!active || handedOff) return;
    handedOff = true;
    root.removeAttribute('data-laolao-startup-home');
    root.removeAttribute('data-laolao-startup-ready');
    root.removeAttribute('data-laolao-startup-reveal');
    root.removeAttribute('data-laolao-startup-busy');
    document.querySelectorAll('.laolao-startup-home, .laolao-startup-home__recent').forEach(node => node.remove());
  };
  const sendFromHome = async (input, pane, dispatch) => {
    if (!active || busy || !input?.value?.trim()) return false;
    if (window.PinkieSessionTools?.dispatchSavePending?.(pane?.state?.sessionKey || sessionKey())) return false;
    // 空白新会话还在备：等它一下（通常不到一秒），备好后输入框和文字都已经在新会话里了。
    if (draft?.state === 'pending') {
      busy = true; root.setAttribute('data-laolao-startup-busy', '1');
      const entry = draft;
      await Promise.race([entry.promise, pause(12000)]);
      busy = false; root.removeAttribute('data-laolao-startup-busy');
      // 等的这段时间首页被换掉或重进了：文字还在输入框里，不发；也不能把首页卡在「忙」上，之后的发送全被吞掉。
      if (!active || draft !== entry) { if (active) mount(); return false; }
      pane = activePane(); input = currentInput(pane);
      if (!input?.value?.trim()) return false;
    }
    const useDraft = draftLive() && paneReady(activePane(draft.key), draft.key);
    if (useDraft) { pane = activePane(draft.key); input = currentInput(pane) || input; }
    const create = document.querySelector('.sidebar-new-session'), createPlain = window.__laolaoSidebar?.createSession;
    if (!useDraft && typeof createPlain !== 'function' && (!create || create.disabled)) { notify('新会话暂时没有准备好，文字还在输入框里。'); return false; }
    const originalKey = sessionKey(), selected = mode(), text = input.value;
    if (selected === 'metre' && window.PinkieSessionTools?.dispatchSavePending?.(pane?.state?.sessionKey || originalKey)) return false;
    const attachments = Array.isArray(pane?.state?.chatAttachments) ? [...pane.state.chatAttachments] : null;
    busy = true; const token = ++operation;
    pendingDraft = {text, input}; input.readOnly = true;
    root.setAttribute('data-laolao-startup-busy', '1'); mount();
    try {
      // Use the existing sidebar workflow, including project binding, names,
      // routing and deduplication. It is the only owner of sessions.create.
      // 首页的第一句话开一个干净的新会话：不进当前项目组，也不继承工作台文件夹。
      if (useDraft) { /* 已经在空白新会话里，不用建也不用跳。 */ }
      else if (typeof createPlain === 'function') void createPlain();
      else {
        creatingNative = true;
        try { create.click(); } finally { creatingNative = false; }
      }
      const next = useDraft ? {key: originalKey, pane, input} : await waitFor(() => {
        if (mode() !== selected) return null;
        const key = sessionKey();
        const livePane = activePane(key);
        return key && key !== originalKey && key.startsWith(`agent:${agentFor(selected)}:`)
          && paneReady(livePane, key) && currentInput(livePane)
          ? {key, pane: livePane, input: currentInput(livePane)} : null;
      }, token, 25000);
      next.input.readOnly = true;
      if (!useDraft) {
        await carrySettings(originalKey, next.key, selected);
        if (attachments?.length) { next.pane.state.chatAttachments = attachments; next.pane.requestUpdate?.(); }
        setDraft(next.input, text);
      }
      await Promise.resolve(next.pane.updateComplete);
      if (!active || token !== operation || mode() !== selected || sessionKey() !== next.key
          || !paneReady(next.pane, next.key)) throw new Error('会话已切换，原文已保留。');
      const send = await waitFor(() => { const button = sendButton(next.pane); return button && !button.disabled ? button : null; },
        token, 3000, '发送暂时没有准备好，原文已保留。');
      const request = {token, mode: selected, key: next.key, pane: next.pane, input: next.input, button: send, text, preparations: []};
      nativeRequest = request;
      // No direct chat.send RPC: the native composer keeps its own attachment,
      // queue, idempotency and offline semantics.
      if (dispatch) await dispatch({input: next.input, pane: next.pane, button: send});
      else {
        sendingNative = true;
        try { send.click(); } finally { sendingNative = false; }
      }
      // 消息已经交给新会话：首页立刻让位给聊天。思考档 / 网页 GPT 的准备
      // 可能要好几分钟，期间一直停在首页会像没发出去。首页只在后台继续跟踪这一单。
      handOff();
      let delivery = 'native';
      for (let index = 0; index < request.preparations.length; index++) {
        const result = await request.preparations[index];
        if (!ownsNativeRequest(request)) throw new Error('会话已切换，原文已保留。');
        if (result?.status === 'blocked' || result?.status === 'cancelled') {
          const error = new Error(result.reason || '发送已停止，原文已保留。');
          error.notified = result.notified; throw error;
        }
        if (result?.status === 'web-direct') delivery = 'web-direct';
      }
      // Start the native acceptance window only after preparation finishes.
      // Web-direct has already confirmed delivery and written its transcript;
      // it intentionally never produces a native chatSending/user event.
      if (delivery !== 'web-direct') await waitFor(() => ownsNativeRequest(request)
        && (next.pane.state?.chatSending || next.pane.state?.chatRunId
          || next.pane.state?.chatMessages?.some(message => message.role === 'user')),
      token, 4000, '消息暂时没有确认发送，原文已保留，请再试一次。');
      next.input.readOnly = false; input.readOnly = false; pendingDraft = null;
      leave();
      return true;
    } catch (error) {
      if (token === operation) {
        if (handedOff) { if (!error.notified) notify(error.message || '暂时没能送出，原文已保留。'); leave(); return false; }
        releaseDraft(); busy = false;
        nativeRequest = null;
        root.removeAttribute('data-laolao-startup-busy'); mount();
        if (!error.notified) notify(error.message || '暂时没能送出，原文已保留。');
      }
      return false;
    }
  };
  window.__laolaoStartupHome = {
    get active() { return active; }, get busy() { return busy; },
    leave, mount, sendFromHome, delegateNativeSend,
    refreshRecent: () => { recent.clear(); schedule(); },
    status: () => ({active, busy, ready, mode: mode(), sessionKey: sessionKey(), draft: draft ? {key: draft.key, state: draft.state, mode: draft.mode} : null}),
  };
  const materialize = () => {
    const welcome = document.querySelector('.laolao-startup-home .agent-chat__welcome');
    welcome?.classList.remove('laolao-welcome--materializing');
    window.requestAnimationFrame(() => welcome?.classList.add('laolao-welcome--materializing'));
    window.setTimeout(() => welcome?.classList.remove('laolao-welcome--materializing'), 1100);
  };
  const watch = () => {
    observer?.disconnect();
    observer = window.Pinkie?.domWatch?.createObserver(schedule);
    observer?.watch(document.body, {childList: true});
  };
  // Mode switch: the transition cover is up when the handoff fires, so the
  // home is in place before the new mode's history could ever be seen.
  const enter = () => {
    if (docked()) return;
    if (active) { remember(); draft = null; schedule(); return; }
    active = true; busy = false; ready = true; operation++; draft = null;
    root.setAttribute('data-laolao-startup-home', '1');
    watch(); mount();
  };
  const pathMatch = (event, selector) => (event.composedPath?.() || [])
    .find(node => node?.matches?.(selector)) || event.target?.closest?.(selector);
  window.addEventListener('keydown', event => {
    if (!active || event.key !== 'Enter' || event.shiftKey || event.isComposing || event.keyCode === 229) return;
    const input = pathMatch(event, '.agent-chat__composer-combobox textarea');
    if (!input) return;
    // 正在选「@ 提及」时，回车是选中那一项，不是发送。
    if (document.querySelector('body > .pinkie-mention')) return;
    event.preventDefault(); event.stopImmediatePropagation();
    void sendFromHome(input, input.closest?.('openclaw-chat-pane') || activePane());
  }, true);
  window.addEventListener('click', event => {
    if (!active || sendingNative) return;
    const send = pathMatch(event, '.chat-send-btn:not(.chat-send-btn--stop)');
    if (send && isSendButton(send) && !send.disabled) {
      event.preventDefault(); event.stopImmediatePropagation();
      const pane = send.closest?.('openclaw-chat-pane') || activePane();
      if (!busy) void sendFromHome(currentInput(pane), pane);
    } else if (!creatingNative && pathMatch(event, '.shell-nav a[href*="session="], .sidebar-new-session')) leave();
  }, true);
  window.addEventListener('pinkie:session-selected', event => {
    if (!active || busy) return;
    if (event.detail?.sessionKey === expectedModeSession) { expectedModeSession = ''; return; }
    // 首页自己换到空白新会话上，不算离开首页。
    if (draft?.key && event.detail?.sessionKey === draft.key) return;
    leave();
  });
  window.addEventListener('laolao:mode-transition-start', () => { switchingSince = Date.now(); });
  window.addEventListener('laolao:mode-session-handoff', event => {
    if (!switchingSince) switchingSince = Date.now();
    expectedModeSession = event.detail?.sessionKey || '';
    if (event.detail?.mode && expectedModeSession) previous.set(event.detail.mode, expectedModeSession);
    if (busy) { operation++; releaseDraft(); busy = false; root.removeAttribute('data-laolao-startup-busy'); }
    enter();
  });
  window.addEventListener('laolao:mode-transition-finished', () => {
    switchingSince = 0;
    if (!active) return;
    mount(); materialize();
  });
  // 网关刚连上（冷启动、断线重连）：上次没备成的空白新会话再备一次。
  window.addEventListener('pinkie:sidebar-gateway-ready', () => {
    if (!active || busy || draft?.state !== 'failed') return;
    draft = null; schedule();
  });
  window.addEventListener('laolao:modechange', () => {
    if (!active) return;
    if (busy) { operation++; releaseDraft(); busy = false; root.removeAttribute('data-laolao-startup-busy'); }
    remember(); schedule();
  });
  window.addEventListener('laolao:splash-cleared', event => {
    if (!active) return;
    if (event.detail?.docked) { leave(); return; }
    ready = true; mount();
    root.removeAttribute('data-laolao-startup-reveal');
    revealObserver?.disconnect();
    materialize();
  });
  const boot = () => {
    if (!active) return;
    const splash = document.getElementById('laolao-splash');
    if (!splash) ready = true;
    mount();
    if (splash) {
      // The existing entry movie uncovers the page before removing its host.
      // Prepare the homepage underneath that cover, so its hole/fade cannot
      // reveal bare wallpaper. The normal splash-cleared event still owns
      // the greeting and particle entrance; the movie itself is unchanged.
      const prepareReveal = () => {
        if (!active || ready || !splash.classList.contains('is-fx-leaving')
            && !splash.classList.contains('is-leaving')) return;
        root.setAttribute('data-laolao-startup-reveal', '1');
        mount();
        revealObserver?.disconnect();
      };
      revealObserver = new MutationObserver(prepareReveal);
      revealObserver.observe(splash, {attributes: true, attributeFilter: ['class']});
      prepareReveal();
    }
    watch();
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, {once: true});
  else boot();
})();
