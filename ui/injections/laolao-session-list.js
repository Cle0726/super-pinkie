/* Independent sidebar DOM: never move Lit-owned native session nodes. */
(() => {
  'use strict';
  const cache=new Map(),loading=new Map(),homeDrafts=new Set(),failures=new Map();
  let current=null,revision=0,archived=false,query='',limit=30,signature='',lastMode='',dataVersion=0;
  const el=(tag,cls='',text='')=>{const n=document.createElement(tag);n.className=cls;n.textContent=text;return n;};
  function button(text,label,action){const b=el('button','laolao-managed-button',text);b.type='button';b.setAttribute('aria-label',label);b.dataset.pinkieTooltip=label;b.onclick=action;return b;}
  function invalidate(){for(const entry of cache.values())entry.stale=true;revision++;signature='';if(current)void load(current.api);}
  const requestedTitles = new Map(), clearingUnread = new Set();
  const internalKey = key => /:(?:unknown|structured-gap|failed-tool-result)$|:internal-session-effects:/i.test(key || '');
  const internalRow = s => internalKey(s.key) || !s.lineage?.parentKey && Boolean(s.meta?.internal);
  const isPersona = key => /:subagent:/iu.test(key || '');
  const MODE_SHORT = {chat: '唠嗑', project: '项目', ideas: '想法', thinking: '想法', learning: '学习', unrestricted: '无限制'};
  const dispatchedGroupId = '__metre-dispatched';
  const openInMode = sessionKey => window.dispatchEvent(new CustomEvent('pinkie:open-session-in-mode', {detail: {sessionKey}}));
  const parentOf = s => {
    if (s.lineage?.detached) return '';
    const parent = s.lineage?.parentKey || s.parentSessionKey || s.spawnedBy;
    return parent && parent !== s.key && parent.split(':')[1] === s.key.split(':')[1] ? parent : '';
  };
  const hasMessages = s => Boolean(s.lastMessagePreview || s.meta?.hasMessages || s.startedAt || s.endedAt); // 跑过一轮就有消息：预览和元数据没读到时，不能当空白对话藏掉
  // Mirror the title rules in session-titles.mjs. Tests compare both sides.
  const segmenter = new Intl.Segmenter(undefined, {granularity: 'grapheme'});
  const lowInformation = /^(?:(?:hi|hey|hello)(?:there|pinkie|碧琪)?|ping|test(?:ing)?\d*|ok(?:ay)?|thanks|thankyou|gotit|yes|yep|sure|continue|goon|你好(?:呀|啊|吗|么|碧琪)?|您好|在(?:吗|不在|不)|嗨|哈[喽啰]|[嗯哦啊]+|测试(?:一下|哈)?\d*|好的?|收到|知道了|可以|对|继续(?:吧|啊|呀)?|接着|明白了|谢谢|早上好|晚安)$/iu;
  const emptyTitle = /^(?:.+?\s*·\s*)?(?:新会话(?:\s*\d+)?|会话\s*\d+|New session(?:\s*\d+)?|Untitled)$/iu;
  const badTitle = /^(?:(?:ou|on|oc|om|wxid|wm|cid|ding|dt)_|\[(?:pinkie-[\w-]+|System)\]|agent:|[0-9a-f]{8}\b)|\s·\s[0-9a-f]{4}$|[\uD800-\uDFFF\uFFFD]/iu;
  function isBadTitle(value, key = '', sessionId = '') {
    const name = String(value || '').trim();
    const effective = name.replace(/[^\p{L}\p{N}]/gu, '');
    return !name || emptyTitle.test(name) || badTitle.test(name)
      || [...segmenter.segment(effective)].length < 4
      || lowInformation.test(effective) || [String(key).split(':').pop(), String(sessionId)].filter(Boolean).some(id => name === id);
  }

  function title(s) {
    if (internalRow(s)) return '后台记录';
    if (isPersona(s.key)) return s.label && !badTitle.test(s.label) ? s.label : s.subagentRole === 'orchestrator' ? '协调分身' : '分身';
    if (['user', 'system'].includes(s.meta?.source) && s.label) return s.label;
    if (s.lineage?.title && (!s.label || !hasMessages(s))) return s.label || s.lineage.title;
    // A dispatched child is named by its dispatch title before its first reply.
    if (!hasMessages(s)) return isChildRow(s) && s.label && !isBadTitle(s.label, s.key, s.sessionId) ? s.label.trim() : '新会话';
    const label = typeof s.label === 'string' ? s.label.trim() : '';
    if (label && !isBadTitle(label, s.key, s.sessionId)) return label;
    return s.meta?.channelTitle || '新会话';
  }

  async function load(api) {
    const key = api.mode + '|' + archived;
    if (loading.has(key) || cache.has(key) && !cache.get(key).stale) return;
    const version = revision, archiveView = archived;
    const list = archived => api.gwRequest('sessions.list', {agentId: api.agentId, archived, includeLastMessage: true, limit: 1000}, 60_000);
    const job = Promise.all([
      list(archiveView), archiveView ? list(false) : null,
      api.gwRequest('pinkie.session.lineage', {agentId: api.agentId}).catch(() => null),
    ]);
    loading.set(key, job);
    try {
      const [data, active, lineage] = await job;
      const owned = s => s.key?.startsWith('agent:' + api.agentId + ':');
      const rows = (data.sessions || []).filter(owned), activeRows = (active?.sessions || []).filter(owned);
      const allRows = [...rows, ...activeRows];
      const awayBy = {};
      const away = Object.entries(lineage?.away || {}).map(([key, child]) => ({...child, key}));
      if (api.mode !== 'metre') for (const child of away) (awayBy[child.parentKey] ||= []).push(child);
      for (const s of allRows) {
        s.away = awayBy[s.key];
        s.lineage = lineage?.children?.[s.key];
        s.phase = lineage?.states?.[s.key]?.phase;
      }
      const keys = [...new Set(allRows.flatMap(s => [s.key, parentOf(s)]).filter(Boolean))];
      const metadata = await api.gwRequest('pinkie.session.title.metadata', {keys}).catch(() => null);
      const outdated = version !== revision; if (outdated && cache.get(key)?.rows.length) return; // 读得慢、期间被标旧：手上没列表就先用这份，再读新的
      for (const s of allRows) {
        s.meta = metadata?.rows?.[s.key];
        s.parentArchived = metadata?.rows?.[parentOf(s)]?.archived === true;
      }
      const activeKeys = new Set((archiveView ? activeRows : rows).map(s => s.key));
      const archivedRunning = Object.entries(lineage?.states || {}).reduce((count, [parent, value]) =>
        count + (!activeKeys.has(parent) ? Math.max(0, Number(value?.runningChildren) || 0) : 0), 0);
      cache.set(key, {rows: archiveView ? [...rows, ...activeRows.filter(s => internalRow(s) || s.parentArchived)] : rows,
        dispatched: !archiveView && api.mode === 'metre'
          ? lineage ? away.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)) : cache.get(key)?.dispatched : [],
        archivedRunning, stale: outdated, version: ++dataVersion}); failures.delete(key);
    } catch (error) {
      if (version !== revision) return;
      const failed = (failures.get(key) || 0) + 1; failures.set(key, failed); // 没读到不等于没有会话：留着旧列表，隔几秒再读，读到为止
      cache.set(key, {rows: [], ...cache.get(key), stale: false, version: ++dataVersion});
      setTimeout(() => { if (failures.has(key)) { cache.get(key).stale = true; if (current && current.api.mode + '|' + archived === key) void load(current.api); } }, Math.min(30_000, 3000 * 2 ** (failed - 1)));
      if (failed === 1 && current?.api.mode === api.mode) api.toast('会话列表暂未刷新：' + (/^gateway timeout$/i.test(error.message) ? '网关超时' : error.message));
    } finally {
      if (loading.get(key) === job) loading.delete(key); signature = '';
      if (current) render(current.section, current.api);
    }
  }

  function ensureVisibleTitles(groups, rows, api) {
    if (archived) return;
    const visible = new Set([...groups.querySelectorAll('.session-row-host')].map(node => node.dataset.sessionKey));
    const candidates = rows.filter(s => visible.has(s.key) && hasMessages(s) && !internalRow(s) && !isPersona(s.key)
      && !['user', 'auto', 'system'].includes(s.meta?.source));
    candidates.sort((a, b) => Number(isBadTitle(b.label, b.key, b.sessionId)) - Number(isBadTitle(a.label, a.key, a.sessionId)));
    const keys = [];
    for (const s of candidates) {
      const marker = JSON.stringify([s.sessionId, s.label, s.lastActivityAt || s.updatedAt]);
      if (requestedTitles.get(s.key) === marker) continue;
      if (requestedTitles.size >= 1500) requestedTitles.delete(requestedTitles.keys().next().value);
      requestedTitles.set(s.key, marker);
      keys.push(s.key);
    }
    for (let offset = 0; offset < keys.length; offset += 20) {
      void api.gwRequest('pinkie.session.title.ensure', {keys: keys.slice(offset, offset + 20)}).catch(() => {});
    }
  }
  // A dispatched child (independent child or worker) always gets a row:
  // it never needs messages first, and while it runs it survives an
  // archived parent, a folded parent and the recent-page limit.
  // Sorting by updatedAt made rows swap places on every update while sessions run. A running or
  // waiting session keeps the stamp it had when first seen so; it moves once, when it settles.
  const frozenStamp = new Map();
  const stampOf = s => {
    if (!isLive(s)) { frozenStamp.delete(s.key); return s.updatedAt || 0; }
    if (!frozenStamp.has(s.key)) frozenStamp.set(s.key, s.updatedAt || 0);
    return frozenStamp.get(s.key);
  };
  const isChildRow = s => Boolean(s.lineage?.parentKey || s.parentSessionKey || s.spawnedBy);
  const isLive = s => ['running', 'waiting'].includes(sessionStatus(s));
  const nodeLive = node => isLive(node.session) || node.workers.some(isLive) || node.parts?.some(isLive)
    || node.children.some(child => isLive(child.session) || child.workers.some(isLive) || child.parts?.some(isLive));
  // Keep independent children and read-only workers grouped even when a
  // search matches a descendant or the parent has been archived.
  // `parts`: parentKey -> dispatched children that live in other modes (Metre). They hang under their
  // parent like any child; a part whose parent is not in the returned tree is the caller's orphan.
  function buildTree(rows, {archive = false, currentKey = '', query = '', parts = {}} = {}) {
    const stamps = new Map(rows.map(s => [s.key, archive ? s.updatedAt || 0 : stampOf(s)]));
    const stamp = s => archive ? s.updatedAt || 0 : stamps.get(s.key) ?? stampOf(s);
    const sorted = [...rows].sort((a, b) => stamp(b) - stamp(a));
    const byKey = new Map(sorted.map(s => [s.key, s]));
    const nodes = new Map();
    const search = query.trim().toLowerCase();
    const matches = s => title(s).toLowerCase().includes(search);
    const partMatches = part => String(part.title || '').toLowerCase().includes(search);
    const visible = s => archive || !internalRow(s) && (!s.parentArchived || isLive(s))
      && (s.key === currentKey || hasMessages(s) || s.hasActiveRun || s.lineage || isChildRow(s));
    const ordinary = sorted.filter(s => !isPersona(s.key) && visible(s));
    for (const s of ordinary) nodes.set(s.key, {session: s, children: [], workers: [], parts: []});
    const roots = [];
    function ordinaryParent(s) {
      const seen = new Set([s.key]);
      let key = parentOf(s);
      while (key && !seen.has(key)) {
        seen.add(key);
        const parent = byKey.get(key);
        if (!parent) return '';
        if (!isPersona(key) && nodes.has(key)) return key;
        key = parentOf(parent);
      }
      return '';
    }
    for (const s of ordinary) {
      const node = nodes.get(s.key);
      const parentKey = ordinaryParent(s);
      const parent = nodes.get(parentKey);
      if (!parent || parentOf(parent.session) === s.key || internalRow(s)) roots.push(node);
      else parent.children.push(node);
    }
    for (const s of sorted) {
      if (!isPersona(s.key) || internalRow(s)) continue;
      const parent = nodes.get(ordinaryParent(s));
      if (parent) parent.workers.push(s);
      // Parent not listed here (other mode, archived, still blank): the worker
      // gets its own row instead of vanishing.
      else if (archive || !s.parentArchived || isLive(s)) roots.push({session: s, children: [], workers: [], parts: []});
    }
    // Normal UI children are one level. If native history has deeper chains,
    // retain the descendants under the first visible root.
    for (const root of roots) {
      const visited = new Set([root.session.key]);
      const stack = [...root.children], flat = [];
      while (stack.length) {
        const child = stack.shift();
        if (visited.has(child.session.key)) continue;
        visited.add(child.session.key);
        flat.push(child);
        stack.push(...child.children);
        child.children = [];
      }
      root.children = flat;
    }
    for (const root of roots) for (const node of [root, ...root.children]) node.parts = (parts[node.session.key] || []).slice();
    // A parent moves up when one of its children was just dispatched or updated.
    for (const root of roots) {
      root.activity = Math.max(stamp(root.session), ...root.workers.map(stamp), ...root.parts.map(stamp),
        ...root.children.flatMap(child => [stamp(child.session), ...child.workers.map(stamp), ...child.parts.map(stamp)]));
    }
    roots.sort((a, b) => b.activity - a.activity);
    if (!search) return roots;
    for (const root of roots) {
      const rootMatches = matches(root.session);
      root.workers = root.workers.filter(matches);
      if (!rootMatches) root.parts = root.parts.filter(partMatches);
      root.children = root.children.filter(child => {
        child.workers = child.workers.filter(matches);
        if (!rootMatches && !matches(child.session)) child.parts = child.parts.filter(partMatches);
        return rootMatches || matches(child.session) || child.workers.length || child.parts.length;
      });
    }
    return roots.filter(root => matches(root.session) || root.children.length || root.workers.length || root.parts.length);
  }

  function recentPage(roots, limit, currentKey) {
    const visible = roots.slice(0, limit);
    const contains = node => node.session.key === currentKey || node.workers.some(worker => worker.key === currentKey)
      || node.parts?.some(part => part.key === currentKey)
      || node.children.some(child => child.session.key === currentKey || child.workers.some(worker => worker.key === currentKey)
        || child.parts?.some(part => part.key === currentKey));
    const selected = currentKey && roots.find(contains);
    if (selected && !visible.includes(selected)) visible.push(selected);
    for (const node of roots) if (!visible.includes(node) && nodeLive(node)) visible.push(node);
    return visible;
  }

  const foldKey = key => 'pinkie:session-sidebar:fold:' + key;
  const temporaryFolds = new Map();
  function folded(key, fallback) {
    if (temporaryFolds.has(key)) return temporaryFolds.get(key);
    try {
      const value = localStorage.getItem(foldKey(key));
      return value === null ? fallback : value === '1';
    } catch { return fallback; }
  }

  function setFolded(key, value) {
    temporaryFolds.set(key, value);
    try { localStorage.setItem(foldKey(key), value ? '1' : '0'); } catch {}
    signature = '';
    if (current) render(current.section, current.api);
  }

  function viewChildren(key) {
    if (!current) return;
    query = '';
    setFolded(key, false);
    const host = [...current.section.querySelectorAll('.session-row-host')].find(node => node.dataset.sessionKey === key);
    host?.scrollIntoView({block: 'nearest'});
  }

  const shapes = {
    running: ['M21 12a9 9 0 1 1-9-9'],
    waiting: ['M21 11.5a8.4 8.4 0 0 1-.9 3.8A8.5 8.5 0 0 1 12.5 20a8.4 8.4 0 0 1-3.8-.9L3 21l1.9-5.7a8.4 8.4 0 0 1-.9-3.8A8.5 8.5 0 0 1 8.7 4a8.4 8.4 0 0 1 3.8-.9h.5a8.5 8.5 0 0 1 8 8v.4z', 'M9 12h6'],
    error: ['M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0', 'M12 7v6m0 3h.01'],
    feishu: ['m22 2-7 20-4-9-9-4 20-7Z', 'M22 2 11 13'],
    chat: ['M20 11.5a7.5 7.5 0 0 1-7.5 7.5H5l1.3-3.2A7.5 7.5 0 1 1 20 11.5Z', 'M10 11h5'],
  };
  const statusLabels = {running: '运行中', waiting: '等你回复', error: '上一轮出错'};
  function sessionIcon(kind, label, className) {
    const icon = el('span', className);
    icon.dataset.pinkieTooltip = label;
    icon.setAttribute('aria-label', label);
    icon.setAttribute('role', 'img');
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    for (const d of shapes[kind]) {
      const line = document.createElementNS(svg.namespaceURI, 'path');
      line.setAttribute('d', d);
      svg.append(line);
    }
    icon.append(svg);
    return icon;
  }

  function sessionStatus(s) {
    if (s.hasActiveRun || s.hasActiveSubagentRun
        || s.hasActiveRun === undefined && /^(?:running|queued)$/i.test(s.status || '')) return 'running';
    if (s.phase === 'waiting') return 'waiting';
    if (s.phase === 'error' || /^(?:error|failed|timeout)$/i.test(s.status || '')) return 'error';
    return '';
  }

  // Compare local calendar days, not elapsed 24-hour periods (DST days can
  // have 23 or 25 hours). Invalid timestamps remain in the oldest section.
  function calendarAge(value, now = Date.now()) {
    const date = new Date(value), today = new Date(now);
    if (!value || !Number.isFinite(date.getTime()) || !Number.isFinite(today.getTime())) return Infinity;
    const day = d => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
    return Math.max(0, Math.floor((day(today) - day(date)) / 86400000));
  }
  function dateGroup(value, now = Date.now()) {
    const age = calendarAge(value, now);
    return age === 0 ? '今天' : age === 1 ? '昨天' : age < 7 ? '7 天内' : age < 30 ? '30 天内' : '更早';
  }
  function dateLabel(value, now = Date.now()) {
    const age = calendarAge(value, now);
    if (!Number.isFinite(age)) return '';
    const date = new Date(value);
    if (age === 0) return String(date.getHours()).padStart(2, '0') + ':' + String(date.getMinutes()).padStart(2, '0');
    if (age < 7) return '周' + '日一二三四五六'[date.getDay()];
    return (date.getMonth() + 1) + '/' + date.getDate();
  }

  function searchRanges(text, ranges) {
    const length = String(text || '').length;
    const valid = (Array.isArray(ranges) ? ranges : [])
      .filter(range => Array.isArray(range) && Number.isInteger(range[0]) && Number.isInteger(range[1]))
      .map(([start, end]) => [Math.max(0, start), Math.min(length, end)])
      .filter(([start, end]) => end > start).sort((a, b) => a[0] - b[0]);
    const merged = [];
    for (const [start, end] of valid) {
      const last = merged[merged.length - 1];
      if (last && start <= last[1]) last[1] = Math.max(last[1], end);
      else merged.push([start, end]);
    }
    return merged;
  }
  function highlightSnippet(node, snippet, ranges) {
    const text = String(snippet || '');
    let offset = 0;
    for (const [start, end] of searchRanges(text, ranges)) {
      node.append(document.createTextNode(text.slice(offset, start)));
      node.append(el('mark', '', text.slice(start, end)));
      offset = end;
    }
    node.append(document.createTextNode(text.slice(offset)));
  }
  function entryIcon(path) {
    const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    icon.setAttribute('viewBox', '0 0 24 24');
    icon.setAttribute('aria-hidden', 'true');
    const shape = document.createElementNS(icon.namespaceURI, 'path');
    shape.setAttribute('d', path); icon.append(shape);
    return icon;
  }

  let searchView = null;
  function scrollToSearchHit(api, result) {
    // Title-only matches have no message to scroll to.
    if (!result.entryId) return;
    const deadline = Date.now() + 15000;
    let lastPage = 0;
    const find = () => {
      if (current?.api.currentKey !== result.key && new URL(location.href).searchParams.get('session') !== result.key) {
        if (Date.now() < deadline) return setTimeout(find, 150);
        return;
      }
      const pane = [...document.querySelectorAll('openclaw-chat-pane')].find(item => item.active === true)
        || document.querySelector('openclaw-chat-pane');
      if (pane?.state?.sessionKey && pane.state.sessionKey !== result.key) {
        if (Date.now() < deadline) setTimeout(find, 150);
        return;
      }
      const messages = [...(pane?.querySelectorAll('[data-message-id]') || [])];
      const excerpt = String(result.snippet || '').replace(/^…|…$/g, '').replace(/\s+/g, ' ').trim();
      const target = messages.find(item => [String(result.entryId || ''), 'msg:' + result.entryId,
        'message:' + result.entryId].includes(item.dataset.messageId)
        || window.PinkieSessionCards?.forkEntryId(item.dataset.messageId, pane?.state?.chatMessages) === result.entryId)
        || (excerpt && messages.find(item => (item.dataset.messageText || '').replace(/\s+/g, ' ').includes(excerpt)));
      if (target) {
        target.scrollIntoView({block: 'center', behavior: 'auto'});
        target.classList.add('pinkie-search-hit');
        setTimeout(() => target.classList.remove('pinkie-search-hit'), 3000);
        return;
      }
      const earlier = pane?.querySelector('[data-pinkie-load-earlier]:not(:disabled)');
      if (earlier && Date.now() - lastPage > 750) { lastPage = Date.now(); earlier.click(); }
      if (Date.now() < deadline) setTimeout(find, 150);
      else api.toast('已打开会话，暂时找不到命中的消息');
    };
    setTimeout(find, 100);
  }

  function openSearch(api) {
    searchView?.close();
    const mask = el('div', 'pinkie-session-search-mask'), dialog = el('section', 'pinkie-session-search-dialog');
    dialog.setAttribute('role', 'dialog'); dialog.setAttribute('aria-modal', 'true'); dialog.setAttribute('aria-label', '搜索当前模式的会话');
    const input = el('input', 'pinkie-session-search-input'); input.type = 'search';
    input.placeholder = '搜索当前模式的会话和聊天内容'; input.setAttribute('aria-label', input.placeholder);
    const filter = el('label', 'pinkie-session-search-filter'), include = el('input');
    include.type = 'checkbox'; include.setAttribute('aria-label', '包含已归档会话');
    filter.append(include, document.createTextNode('含已归档'));
    const results = el('div', 'pinkie-session-search-results'); results.setAttribute('role', 'listbox'); results.setAttribute('aria-label', '搜索结果');
    const status = el('div', 'pinkie-session-search-status', '输入关键词搜索当前模式'); status.setAttribute('role', 'status');
    dialog.append(input, filter, status, results); mask.append(dialog); document.body.append(mask);
    let timer = 0, serial = 0, items = [], selected = 0, closed = false;
    const escape = event => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
      event.preventDefault(); event.stopPropagation(); close();
      // Only Escape restores focus; the sidebar may have redrawn while searching.
      if (document.activeElement === document.body) current?.section.querySelector('.pinkie-sidebar-entry--search')?.focus({preventScroll: true});
    };
    const close = () => { closed = true; serial++; clearTimeout(timer); document.removeEventListener('keydown', escape, true); mask.remove(); if (searchView?.mask === mask) searchView = null; };
    document.addEventListener('keydown', escape, true); searchView = {mask, mode: api.mode, close};
    const open = item => {
      if (!item) return;
      close();
      if (item.dispatched) openInMode(item.key);
      else { api.navigateSession(item.key); scrollToSearchHit(api, item); }
    };
    function paint() {
      const refocus = results.contains(document.activeElement); results.replaceChildren();
      items.forEach((item, index) => {
        const row = button('', '打开会话：' + item.title, () => open(item));
        row.className = 'pinkie-session-search-result'; row.setAttribute('role', 'option'); row.setAttribute('aria-selected', String(index === selected));
        const excerpt = el('span', 'pinkie-session-search-snippet'); highlightSnippet(excerpt, item.snippet, item.hitRanges);
        row.append(el('span', 'pinkie-session-search-title', item.title || '新会话'), excerpt, el('span', 'pinkie-session-search-time', dateLabel(item.updatedAt)));
        row.onfocus = row.onpointermove = event => {
          if (selected === index || (event.type === 'pointermove' && results.contains(document.activeElement))) return;
          results.children[selected]?.setAttribute('aria-selected', 'false'); selected = index; row.setAttribute('aria-selected', 'true');
        };
        results.append(row);
      });
      if (refocus) (results.children[selected] || input).focus({preventScroll: true});
    }
    function scheduleSearch() {
      clearTimeout(timer);
      const requestId = ++serial, queryText = input.value.trim();
      items = []; selected = 0; paint();
      if (!queryText) { status.textContent = '输入关键词搜索当前模式'; return; }
      status.textContent = '正在搜索…';
      timer = setTimeout(async () => {
        try {
          const reply = await api.gwRequest('pinkie.session.search', {agentId: api.agentId, mode: api.mode,
            query: queryText, includeArchived: include.checked, limit: 30});
          if (closed || serial !== requestId) return;
          if (reply?.ok === false) throw new Error(reply.error || '搜索暂不可用');
          items = Array.isArray(reply?.results) ? reply.results.filter(item =>
            String(item?.key || '').startsWith('agent:' + api.agentId + ':')) : [];
          if (api.mode === 'metre') {
            const matches = (cache.get('metre|false')?.dispatched || []).filter(part =>
              String(part.title || '').toLowerCase().includes(queryText.toLowerCase()));
            items.push(...matches.map(part => ({...part, dispatched: true})));
          }
          status.textContent = items.length ? `找到 ${items.length} 条结果` : '没有找到匹配的会话';
          paint();
        } catch (error) {
          if (!closed && serial === requestId) status.textContent = error?.message || '搜索暂不可用';
        }
      }, 200);
    }
    input.oninput = scheduleSearch; include.onchange = scheduleSearch;
    mask.onpointerdown = event => { if (event.target === mask) close(); };
    dialog.onkeydown = event => {
      if (event.defaultPrevented) return;
      if (event.key === 'Enter' && !event.isComposing && event.keyCode !== 229 && event.target === input && items.length) { event.preventDefault(); open(items[selected]); }
      else if (event.isComposing || event.keyCode === 229) return;
      else if (event.key === 'Tab' && !event.altKey && !event.metaKey && !event.ctrlKey) {
        const stops = [input, include, ...results.children], step = event.shiftKey ? -1 : 1;
        event.preventDefault(); stops[(stops.indexOf(event.target) + step + stops.length) % stops.length].focus();
      } else if (items.length && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
        event.preventDefault(); selected = (selected + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
        paint(); results.children[selected]?.scrollIntoView({block: 'nearest'});
      }
    };
    input.focus();
  }

  function readCurrent(rows, api) {
    const key = api.currentKey;
    const row = rows.find(s => s.key === key && s.unread);
    if (!row || clearingUnread.has(key)) return;
    clearingUnread.add(key);
    void api.gwRequest('sessions.patch', {key, agentId: api.agentId, unread: false}).then(() => {
      row.unread = false;
      signature = '';
      if (current) render(current.section, current.api);
    }).catch(() => {}).finally(() => clearingUnread.delete(key));
  }

  const selectedKeys = new Set();
  let selectionAnchor = '';
  function nextSelection(order, previous, anchor, key, range, additive) {
    const picked = new Set(previous);
    const start = order.indexOf(anchor), end = order.indexOf(key);
    if (range && start >= 0 && end >= 0) {
      if (!additive) picked.clear();
      for (const item of order.slice(Math.min(start, end), Math.max(start, end) + 1)) picked.add(item);
    } else if (picked.has(key)) picked.delete(key);
    else picked.add(key);
    return [...picked];
  }
  function updateSelection() {
    if (!current) return;
    const section = current.section;
    for (const row of section.querySelectorAll('.session-row-host')) {
      row.classList.toggle('pinkie-session-selected', selectedKeys.has(row.dataset.sessionKey));
    }
    let bar = section.querySelector('.pinkie-session-selection-bar');
    if (!selectedKeys.size || archived) { bar?.remove(); return; }
    if (!bar) { bar = el('div', 'pinkie-session-selection-bar'); section.append(bar); }
    bar.replaceChildren();
    const count = el('span', 'pinkie-session-selection-count', '已选 ' + selectedKeys.size + ' 个');
    count.setAttribute('role', 'status'); bar.append(count);
    const done = keys => { for (const key of keys || []) selectedKeys.delete(key); updateSelection(); };
    bar.append(
      button('归档', '归档所选会话', async () => done(await current.api.archiveMany([...selectedKeys]))),
      button('移进项目…', '将所选会话移进项目', event => current.api.openBulkProjectMenu(event.currentTarget, [...selectedKeys], done)),
      button('删除', '删除所选会话', () => current.api.askDeleteSelected([...selectedKeys], done)),
      button('取消', '取消多选', () => { selectedKeys.clear(); selectionAnchor = ''; updateSelection(); }),
    );
  }
  function selectFromClick(key, event) {
    if (archived || isPersona(key) || !(event.metaKey || event.ctrlKey || event.shiftKey)) return false;
    const order = [...current.section.querySelectorAll('.session-row-host:not(.pinkie-session-persona,.pinkie-session-part)')]
      .map(row => row.dataset.sessionKey).filter(Boolean);
    const next = nextSelection(order, selectedKeys, selectionAnchor, key, event.shiftKey, event.metaKey || event.ctrlKey);
    selectedKeys.clear(); for (const item of next) selectedKeys.add(item);
    if (!event.shiftKey || !selectionAnchor) selectionAnchor = key;
    updateSelection();
    return true;
  }
  function beginRename(key) {
    if (!current || archived || isPersona(key)) return;
    const row = [...current.section.querySelectorAll('.session-row-host')].find(item => item.dataset.sessionKey === key);
    const name = row?.querySelector('.sidebar-recent-session__name');
    if (!name || row.querySelector('[data-pinkie-rename]')) return;
    const original = name.textContent;
    const input = el('input', 'pinkie-session-rename');
    input.dataset.pinkieRename = '1'; input.value = original; input.maxLength = 120;
    input.setAttribute('aria-label', '重命名会话');
    name.replaceWith(input);
    let saving = false;
    const cancel = () => { if (input.isConnected) input.replaceWith(name); };
    input.onblur = () => { if (!saving) cancel(); };
    input.onkeydown = async event => {
      event.stopPropagation();
      if (event.key === 'Escape') { event.preventDefault(); cancel(); row.querySelector('a')?.focus(); return; }
      if (event.key !== 'Enter' || saving) return;
      event.preventDefault();
      const title = input.value.trim();
      if (!title) { current.api.toast('会话名称不能为空'); return; }
      if (title === original) { cancel(); return; }
      const api = current.api; saving = true; input.disabled = true;
      try {
        const reply = await api.gwRequest('pinkie.session.rename', {key, title});
        if (reply?.ok === false) throw new Error(reply.error || '重命名失败');
        invalidate(); api.toast('会话名称已保存');
      } catch (error) {
        saving = false; input.disabled = false; api.toast(error?.message || '重命名失败'); input.focus();
      }
    };
    input.focus(); input.select();
  }
  let clickTimer = 0;
  function handleLinkClick(key,event) {
    if (selectFromClick(key,event)) return true;
    if (event.metaKey || event.ctrlKey || event.shiftKey || archived || isPersona(key)) return false;
    clearTimeout(clickTimer);
    if (event.detail >= 2) beginRename(key);
    else if (event.detail === 0) current.api.navigateSession(key);
    else { const api=current.api; clickTimer=setTimeout(()=>api.navigateSession(key),220); }
    return true;
  }

  function row(s, api, {children = 0, collapsed = false, worker = false} = {}) {
    const n = el('div', 'sidebar-recent-session session-row-host');
    n.dataset.sessionKey = s.key;
    n.classList.toggle('sidebar-recent-session--active', s.key === api.currentKey);
    n.classList.toggle('pinkie-session-persona', worker);
    if(!worker && !archived) {
      n.draggable=true;
      n.ondragstart=event=>{event.dataTransfer.setData('application/x-pinkie-session',s.key);event.dataTransfer.effectAllowed='move';};
    }
    const name = title(s);
    const link = el('a', 'sidebar-recent-session__link');
    link.href = '/chat?session=' + encodeURIComponent(s.key);
    const origin = s.lineage?.cross ? MODE_SHORT[s.lineage.fromMode] : '';
    link.dataset.pinkieTooltip = worker ? name + '（只读）' : origin ? name + '（从' + origin + '模式转来）' : name;
    const channel = s.meta?.channel;
    if (channel) link.append(sessionIcon(channel === 'feishu' ? 'feishu' : 'chat',
      s.meta.channelTitle || channel, 'pinkie-session-icon pinkie-session-channel'));
    if (origin) link.append(el('span', 'pinkie-session-origin', origin));
    link.append(el('span', 'sidebar-recent-session__name', name));
    link.onclick = e => {
      if (e.metaKey || e.ctrlKey || e.shiftKey) return;
      e.preventDefault();
      api.navigateSession(s.key);
    };
    const aside = el('span', 'session-row-aside');
    const phase = sessionStatus(s);
    if (phase) aside.append(sessionIcon(phase, statusLabels[phase], 'pinkie-session-icon pinkie-session-status--' + phase));
    if (s.unread) {
      const dot = el('span', 'pinkie-session-unread');
      dot.dataset.pinkieTooltip = '未读';
      dot.setAttribute('aria-label', '未读');
      dot.setAttribute('role', 'img');
      aside.append(dot);
    }
    if (!phase && !s.unread && !s.away?.length) {
      const time = dateLabel(s.updatedAt);
      if (time) aside.append(el('time', 'pinkie-session-time', time));
    }
    // 这个会话在别的模式里开的子会话：点了切到那个模式、落在那个会话上。最多列两个，其余看卡片。
    // 一行只放一个：一个就写去哪个模式，多个写个数（点了去第一个，其余的在聊天里的气球和卡片上）。标题不能被挤没。
    const away = !worker && !archived && api.mode !== 'metre' && s.away || [];
    if (away.length) {
      const child = away[0], where = MODE_SHORT[child.mode] || '另一个';
      const go = button('↗' + (away.length > 1 ? away.length : where),
        away.length > 1 ? '在别的模式里开了 ' + away.length + ' 个子会话，去' + where + '模式打开：' + (child.title || '子会话') : '去' + where + '模式打开：' + (child.title || '子会话'),
        () => window.dispatchEvent(new CustomEvent('pinkie:open-session-in-mode', {detail: {sessionKey: child.key}})));
      go.classList.add('pinkie-session-away');
      aside.append(go);
    }
    if (children) {
      const expand = button(String(children), (collapsed ? '展开' : '收起') + name + '的子会话',
        () => setFolded(archived ? 'archive:' + s.key : s.key, !collapsed));
      expand.classList.add('pinkie-session-fold');
      expand.textContent = '';
      expand.append(el('span', 'pinkie-session-fold__count', String(children)));
      expand.setAttribute('aria-expanded', String(!collapsed));
      aside.append(expand);
    }
    const actions = el('span', 'laolao-row-actions');
    if (archived && s.archived) {
      actions.append(
        button('↶', '恢复会话：' + name, async e => {
          const b = e.currentTarget;
          b.disabled = true;
          try { await api.patchSession(s.key, {archived: false}); api.toast('会话已恢复，记录和项目绑定都保留'); }
          catch (error) { api.toast(error.message); }
          finally { b.disabled = false; }
        }),
        button('⋯', '管理已归档会话：' + name, e => api.sessionMenu(e.currentTarget, s.key, name, true))
      );
    } else if (!worker && !archived) {
      actions.append(button('⋯', '管理会话：' + name, e => api.sessionMenu(e.currentTarget, s.key, name, false, {
        detachable: Boolean(s.lineage?.parentKey && !s.lineage.detached), children,
        isChild: Boolean(s.lineage?.parentKey || s.parentSessionKey || s.spawnedBy),
      })));
    }
    aside.append(actions);
    n.append(link, aside);
    return n;
  }

  // One entry per dispatch, independent of the parent’s position or fold state.
  function awayRow(part, api) {
    const n = el('div', 'sidebar-recent-session session-row-host pinkie-session-part');
    n.dataset.sessionKey = part.key;
    const name = part.title || '子会话', where = MODE_SHORT[part.mode] || '';
    const role = /^agent:roles:pinkie-child:/.test(part.key) ? part.roleName : '';
    const link = el('a', 'sidebar-recent-session__link');
    link.href = '/chat?session=' + encodeURIComponent(part.key);
    link.dataset.pinkieTooltip = role ? name + '（角色：' + role + '）' : where ? name + '（在' + where + '模式，点了切过去）' : name;
    link.append(el('span', 'sidebar-recent-session__name', name));
    link.onclick = e => {
      if (e.metaKey || e.ctrlKey || e.shiftKey) return;
      e.preventDefault();
      openInMode(part.key);
    };
    const aside = el('span', 'session-row-aside');
    if (role || where) aside.append(el('span', 'pinkie-session-origin pinkie-session-part__mode', role || where));
    const phase = sessionStatus(part);
    if (phase) aside.append(sessionIcon(phase, statusLabels[phase], 'pinkie-session-icon pinkie-session-status--' + phase));
    else {
      const time = dateLabel(part.updatedAt);
      if (time) aside.append(el('time', 'pinkie-session-time', time));
    }
    if (typeof api?.dispatchedMenu === 'function') {
      const actions = el('span', 'laolao-row-actions');
      actions.append(button('⋯', '管理派发的会话：' + name, e => api.dispatchedMenu(e.currentTarget, part.key, name,
        {open: () => openInMode(part.key), live: sessionStatus(part) === 'running'})));
      aside.append(actions);
    }
    n.append(link, aside);
    return n;
  }

  // 派发的会话：可收起；收起时还在跑/等回复的照样露出来。头上 ⋯ 一键归档已结束的。
  function dispatchedGroup(parts, api) {
    const section = el('section', 'laolao-group');
    section.dataset.laolaoGroup = dispatchedGroupId;
    const head = el('div', 'laolao-group__head');
    const collapsed = !query.trim() && !!api.state.collapsed?.[dispatchedGroupId];
    const name = '派发的会话';
    const label = el('span', 'laolao-group__label', name);
    const toggle = button(collapsed ? '›' : '⌄', (collapsed ? '展开' : '收起') + name, () => api.toggleGroup(dispatchedGroupId));
    toggle.classList.add('laolao-group__toggle');
    toggle.setAttribute('aria-expanded', String(!collapsed));
    label.onclick = () => api.toggleGroup(dispatchedGroupId);
    head.append(label, toggle, el('span', 'laolao-group__count', String(parts.length)));
    if (typeof api.dispatchedGroupMenu === 'function') {
      const idle = parts.filter(part => !isLive(part)).map(part => part.key);
      const more = button('⋯', '管理派发的会话', e => api.dispatchedGroupMenu(e.currentTarget, {idle, total: parts.length}));
      more.classList.add('laolao-group__action');
      head.append(more);
    }
    section.append(head);
    const shown = collapsed ? parts.filter(part => isLive(part) || part.key === api.currentKey) : parts;
    if (shown.length) {
      const list = el('div', 'laolao-group__list');
      list.append(...shown.map(part => awayRow(part, api)));
      section.append(list);
    }
    return section;
  }

  function addWorkers(host, node, api) {
    if (!node.workers.length) return;
    const key = 'workers:' + node.session.key;
    // Shown by default; folding is only ever the user's choice, and even then a
    // running worker keeps its row.
    const collapsed = !query.trim() && folded(key, false);
    const list = el('div', 'pinkie-session-branch pinkie-session-workers');
    const toggle = button((collapsed ? '›' : '⌄') + ' 分身 ' + node.workers.length,
      (collapsed ? '展开' : '收起') + '分身', () => setFolded(key, !collapsed));
    toggle.setAttribute('aria-expanded', String(!collapsed));
    list.append(toggle);
    for (const s of node.workers) if (!collapsed || s.key === api.currentKey || isLive(s)) list.append(row(s, api, {worker: true}));
    host.append(list);
  }

  function addTree(host, node, api) {
    const key = archived ? 'archive:' + node.session.key : node.session.key;
    const collapsed = !query.trim() && folded(key, archived);
    const parts = node.parts || [];
    host.append(row(node.session, api, {children: node.children.length + parts.length, collapsed, worker: isPersona(node.session.key)}));
    const shown = collapsed ? node.children.filter(child => child.session.key === api.currentKey
      || child.workers.some(worker => worker.key === api.currentKey)
      || isLive(child.session) || child.workers.some(isLive) || child.parts?.some(isLive)) : node.children;
    // Dispatched children live in other modes, so they are never part of `children`; they sit
    // under the same parent. Folding hides finished ones, a running or open one stays.
    const shownParts = collapsed ? parts.filter(part => isLive(part) || part.key === api.currentKey) : parts;
    if (shown.length || shownParts.length) {
      const branch = el('div', 'pinkie-session-branch');
      for (const child of shown) {
        branch.append(row(child.session, api));
        addWorkers(branch, child, api);
        for (const part of child.parts || []) branch.append(awayRow(part, api));
      }
      for (const part of shownParts) branch.append(awayRow(part, api));
      host.append(branch);
    }
    addWorkers(host, node, api);
  }
  function group(id,name,rows,api,project){
    const n=el('section','laolao-group');n.dataset.laolaoGroup=id;
    if(project) {
      n.ondragover=event=>{
        if(!Array.from(event.dataTransfer?.types||[]).includes('application/x-pinkie-session'))return;
        event.preventDefault();event.dataTransfer.dropEffect='move';n.classList.add('pinkie-project-drop-target');
      };
      n.ondragleave=event=>{if(!n.contains(event.relatedTarget))n.classList.remove('pinkie-project-drop-target');};
      n.ondrop=event=>{
        event.preventDefault();n.classList.remove('pinkie-project-drop-target');
        const key=event.dataTransfer?.getData('application/x-pinkie-session');
        if(key)void api.assignToProject(key,name);
      };
    }
    const head=el('div','laolao-group__head');const collapsed=!!api.state.collapsed[id];
    const toggle=button(collapsed?'›':'⌄',(collapsed?'展开':'收起')+name,()=>api.toggleGroup(id));toggle.classList.add('laolao-group__toggle');toggle.setAttribute('aria-expanded',String(!collapsed));
    const label=el('span','laolao-group__label',name);label.onclick=()=>api.toggleGroup(id);
    head.append(label,toggle,el('span','laolao-group__count',String(rows.reduce((count, node) => count + [node, ...node.children].filter(item => hasMessages(item.session)).length
      + [node, ...node.children].reduce((sum, item) => sum + (item.parts?.length || 0), 0), 0) || '')));
    if(id==='__recent') {
      const more=button('⋯','最近会话菜单',e=>api.openRecentMenu(e.currentTarget,()=>{
        archived=true;limit=30;signature='';render(current.section,current.api);
      },cache.get(api.mode+'|false')?.archivedRunning||0));
      more.classList.add('laolao-group__action','pinkie-recent-menu');
      head.append(more);
    }
    if(project){
      const add=button('＋','在项目「'+name+'」中新建会话',async()=>{add.disabled=true;try{await api.createProjectSession(name);}finally{add.disabled=false;}});add.classList.add('laolao-group__action');
      const settings=button('⋯','管理项目「'+name+'」',e=>api.openProjectSettings(e.currentTarget,name));settings.classList.add('laolao-group__action');head.append(add,settings);
      const path=api.state.projectFolders[name];
      if(path){const open=button('打开','在 Finder 中打开项目「'+name+'」',()=>api.revealProject(path));open.classList.add('laolao-group__action','laolao-group__open');head.insertBefore(open,settings);}
    }
    n.append(head);
    // A folded group still lists the sessions whose dispatched children are running.
    const liveRows=collapsed?rows.filter(nodeLive):[];
    if(liveRows.length){const list=el('div','laolao-group__list');for(const node of liveRows)addTree(list,node,api);n.append(list);}
    if(!collapsed){
      const list=el('div','laolao-group__list');
      if(id==='__recent') {
        const now=Date.now();
        for(const label of ['今天','昨天','7 天内','30 天内','更早']) {
          const matching=rows.filter(node=>dateGroup(node.activity??node.session.updatedAt,now)===label);
          if(!matching.length)continue;
          list.append(el('div','pinkie-session-date',label));
          for(const node of matching)addTree(list,node,api);
        }
      } else for(const node of rows)addTree(list,node,api);
      if(!rows.length)list.append(el('div','laolao-group__empty',loading.size||failures.has(current?.api.mode+'|'+archived)?'正在读取…':project?'点 ＋ 开始一个会话':'暂无会话'));
      if(project&&api.state.projectFolders[name]){const p=el('div','laolao-project__path',api.state.projectFolders[name].replace(/^\/Users\/[^/]+/,'~'));p.dataset.pinkieTooltip=api.state.projectFolders[name];n.append(p);}
      n.append(list);
    }
    return n;
  }
  function render(section,api){
    current={section,api};
    if(searchView && searchView.mode!==api.mode)searchView.close();
    if(lastMode!==api.mode){lastMode=api.mode;query='';archived=false;limit=30;signature='';selectedKeys.clear();selectionAnchor='';}
    const key=api.mode+'|'+archived;void load(api);
    // Only our DOM is rebuilt. Native list remains mounted and can reconcile safely.
    section.classList.add('laolao-managed-sessions');
    document.documentElement.setAttribute('data-laolao-sessions-managed','1');
    let host=section.querySelector('#laolao-session-manager');
    if(!host){host=el('div');host.id='laolao-session-manager';section.append(host);signature='';}
    // Keep all three shortcuts above the scrolling list. The native section may
    // be rebuilt by Lit, so recover an existing control group before creating it.
    let controls=section.querySelector('.laolao-session-controls');
    if(!controls){controls=el('div','laolao-session-controls');signature='';}
    if(controls.parentElement!==section || controls.nextElementSibling!==host) section.insertBefore(controls,host);
    const newSession=section.querySelector('.sidebar-new-session:not(.sidebar-new-session--worktree)');
    if(newSession)newSession.dataset.pinkieShortcut=/Mac|iPhone|iPad/i.test(navigator.platform||'')?'⌘N':'Ctrl+N';
    // 「新会话」的加号是原生界面画的（Lit 管着），不替换它的节点：旁边放上碧琪的气球，原来的用样式收起。
    if(newSession&&!newSession.querySelector(':scope > .pinkie-new-session-ic')){const art=window.PinkieIcons?.node('new-session');if(art){art.classList.add('pinkie-new-session-ic');newSession.prepend(art);}}
    const cached = cache.get(key);
    const rows = cached?.rows || [];
    // 首页开着时，输入框挂在一个还没发过消息的空白新会话上；它在发出第一句话之前不进列表（离开首页的那一下也不进）。
    const onHome = document.documentElement.hasAttribute('data-laolao-startup-home');
    const homeDraft = onHome ? String(window.__laolaoStartupHome?.status?.()?.draft?.key || '') : ''; if (homeDraft) homeDrafts.add(homeDraft);
    const next = JSON.stringify([api.mode, archived, query, limit, cached?.version, api.state, api.currentKey, onHome, homeDraft, new Date().toDateString()]);
    if(signature===next)return;signature=next;
    const metreNav = api.mode === 'metre' ? [...controls.querySelectorAll(':scope > .pk-metre-nav')] : []; controls.replaceChildren(); // 留住「总谱」：拿掉再等它补回来，整个列表会上下跳 36px
    const search=button('','搜索当前模式的会话',()=>openSearch(api));
    search.append(window.PinkieIcons?.node('search')||entryIcon('M21 21l-4.35-4.35M19 10.5a8.5 8.5 0 1 1-17 0 8.5 8.5 0 0 1 17 0Z'),el('span','','搜索'));
    search.classList.add('pinkie-sidebar-entry','pinkie-sidebar-entry--search');
    const artifacts=button('','打开作品库',()=>{
      if(window.PinkieArtifacts?.open) window.PinkieArtifacts.open();
      else api.toast('作品库正在准备中');
    });
    artifacts.append(window.PinkieIcons?.node('works')||entryIcon('M4 4h16v16H4zM4 9h16M9 9v11'),el('span','','作品'));
    artifacts.classList.add('pinkie-sidebar-entry','pinkie-sidebar-entry--artifacts');
    controls.append(search,artifacts,...metreNav);
    if(archived) controls.append(button('‹ 返回','返回进行中的会话',()=>{archived=false;limit=30;signature='';render(section,api);}));
    const old=host.querySelector('.laolao-managed-groups');const groups=el('div','laolao-managed-groups');
    // H1: temp sessions never join the list; the open one sits on top with a dashed circle.
    const isTemp = key => /:dashboard:temp-[0-9a-f-]{36}$/i.test(String(key || ''));
    // Dispatched children (other modes) belong under their parent in the list.
    const partsBy = {};
    if (!archived) for (const part of cached?.dispatched || []) if (part.parentKey) (partsBy[part.parentKey] ||= []).push(part);
    const tree = buildTree(rows.filter(s => !isTemp(s.key) && s.key !== homeDraft && !(homeDrafts.has(s.key) && !hasMessages(s) && !s.hasActiveRun && !isLive(s))), {archive: archived, currentKey: onHome ? '' : api.currentKey, query, parts: partsBy});
    if (!archived && isTemp(api.currentKey)) {
      const tempRow = row({key: api.currentKey, label: '临时会话', meta: {source: 'system'}, updatedAt: Date.now()}, api);
      tempRow.classList.add('pinkie-session-temp-row');
      tempRow.draggable = false;
      tempRow.querySelector('.sidebar-recent-session__link')?.prepend(el('span', 'pinkie-temp-dot'));
      const tempGroup = el('div', 'laolao-group pinkie-temp-group');
      tempGroup.append(tempRow);
      groups.append(tempGroup);
    }
    if (archived) groups.append(group('__archive', '已归档', tree, api));
    else {
      const pinned = node => [node, ...node.children].some(item => api.state.pins.includes(item.session.key));
      const pinnedRows = tree.filter(pinned);
      if (pinnedRows.length) groups.append(group('__pins', '置顶', pinnedRows, api));
      // Only a dispatch whose parent is not in the list (archived, deleted, outside this mode) gets its own group.
      const nested = new Set(tree.flatMap(node => [node.session.key, ...node.children.map(child => child.session.key)]));
      const needle = query.trim().toLowerCase();
      const orphans = (cached?.dispatched || []).filter(part => !nested.has(part.parentKey)
        && (!needle || String(part.title || '').toLowerCase().includes(needle)));
      if (orphans.length) groups.append(dispatchedGroup(orphans, api));
      if(Object.keys(api.state.projects).length) {
        const heading = el('div', 'laolao-group__head pinkie-project-heading');
        heading.append(el('span', 'laolao-group__label', '项目'));
        const add = button('＋', '选择文件夹并建立项目', () => api.addFolderProject(null, {bindCurrent: false}));
        add.classList.add('laolao-group__action', 'laolao-group__add-project');
        heading.append(add);
        groups.append(heading);
      }
      const assigned = new Set();
      for (const [name, keys] of Object.entries(api.state.projects)) {
        const members = new Set(keys);
        const projectRows = tree.filter(node => !pinned(node) && (members.has(node.session.key)
          || node.session.lineage?.detached && members.has(node.session.lineage.parentKey)));
        for (const node of projectRows) assigned.add(node.session.key);
        if (query && !projectRows.length && !name.toLowerCase().includes(query.toLowerCase())) continue;
        groups.append(group('proj:' + name, name, projectRows, api, true));
      }
      const recent = tree.filter(node => !assigned.has(node.session.key) && !pinned(node));
      groups.append(group('__recent', '最近', recentPage(recent, limit, api.currentKey), api));
      if (recent.length > limit) groups.append(button('显示更多会话', '显示更多当前模式会话', () => {
        limit += 30; signature = ''; render(section, api);
      }));
    }
    if (api.mode === 'metre') window.PinkieMetreList?.decorate(groups, [...rows, ...(cached?.dispatched || [])], api); if(old)old.replaceWith(groups);else host.append(groups);   // Metre：一层分组、状态记号、相对时间、悬停小键（laolao-metre-list.js）
    updateSelection();
    ensureVisibleTitles(groups, rows, api);
    if (!archived) readCurrent(rows, api);
  }
  function chooseFolder(value,request){
    return new Promise(resolve=>{
      const mask=el('div','laolao-modal-mask');const dialog=el('form','laolao-modal');dialog.setAttribute('role','dialog');dialog.setAttribute('aria-modal','true');
      dialog.append(el('h3','laolao-modal__title','选择项目文件夹'),el('p','laolao-modal__body','浏览器不能直接取得本机文件夹路径。粘贴完整路径即可，App 内仍可使用系统选择器。'));
      const input=el('input','laolao-menu__input');input.value=value||'';input.placeholder='/完整路径/项目文件夹';input.setAttribute('aria-label','项目文件夹完整路径');dialog.append(input);
      const error=el('p','laolao-modal__body');error.setAttribute('role','status');dialog.append(error);
      const actions=el('div','laolao-modal__buttons');const cancel=button('取消','取消选择文件夹',()=>finish(null));const ok=button('使用这个文件夹','确认项目文件夹',()=>{});ok.type='submit';actions.append(cancel,ok);dialog.append(actions);mask.append(dialog);document.body.append(mask);
      function finish(result){mask.remove();resolve(result);}
      dialog.onsubmit=async e=>{e.preventDefault();ok.disabled=true;try{const result=await request('pinkie.project.validate',{path:input.value.trim()});finish({path:result.path,name:result.path.split('/').filter(Boolean).pop()});}catch(e){error.textContent=e.message;}finally{ok.disabled=false;}};
      mask.onkeydown=e=>{if(e.key==='Escape')finish(null);};input.focus();
    });
  }
  window.PinkieSessionList={render,invalidate,chooseFolder,isBadTitle,buildTree,recentPage,viewChildren,sessionStatus,dateGroup,dateLabel,searchRanges,nextSelection,handleLinkClick,beginRename};
  if(typeof document!=='undefined')document.addEventListener('keydown',event=>{
    if(event.key==='Escape' && selectedKeys.size){selectedKeys.clear();selectionAnchor='';updateSelection();}
    if(!current || !event.target?.closest?.('#laolao-session-manager') || event.target.matches?.('input,textarea,[contenteditable="true"]'))return;
    const row=event.target.closest('.session-row-host');
    if(!row)return;
    const links=[...current.section.querySelectorAll('.session-row-host a.sidebar-recent-session__link')];
    const index=links.indexOf(row.querySelector('a.sidebar-recent-session__link'));
    if(event.key==='ArrowDown'||event.key==='ArrowUp'){
      event.preventDefault();links[Math.max(0,Math.min(links.length-1,index+(event.key==='ArrowDown'?1:-1)))]?.focus();
    } else if(event.key==='F2' && !isPersona(row.dataset.sessionKey) && !row.classList.contains('pinkie-session-part')) {
      event.preventDefault();beginRename(row.dataset.sessionKey);
    } else if(event.key==='Delete' && !archived && !isPersona(row.dataset.sessionKey) && !row.classList.contains('pinkie-session-part')) {
      event.preventDefault();void current.api.archiveWithUndo(row.dataset.sessionKey);
    }
  });
  let refreshTimer;
  function refreshSoon() {
    if (refreshTimer) return;
    refreshTimer = setTimeout(() => { refreshTimer = null; invalidate(); }, 250);
  }
  window.addEventListener('laolao:sessions-changed', refreshSoon);
  window.addEventListener('pinkie:sidebar-gateway-ready', refreshSoon);
  window.addEventListener('pinkie:gateway-event', ({detail}) => {
    if (detail?.event === 'agent' && detail.payload?.stream === 'lifecycle') refreshSoon();
  });
})();
