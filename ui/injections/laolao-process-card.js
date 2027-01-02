/* laolao-process-card：给“碧琪的工作过程”卡片补上实时思考（[data-pinkie-thinking]）和状态表情（[data-pinkie-status]），
   不碰 Lit 管理的节点；事件来自 laolao-sidebar 广播的 pinkie:gateway-event。 */
(() => {
  "use strict";
  if (window.__laolaoProcessCard) return;
  const STORE = "laolao:process-thinking:v1";
  const MAX_CARDS = 80;
  const MAX_TEXT = 32000;
  // 进阶调节 can change both; untouched they are the constants above.
  const tuned = (key, fallback) => window.PinkieTuning ? window.PinkieTuning.num(key, fallback) : fallback;
  const maxCards = () => tuned("process.maxCards", MAX_CARDS);
  const maxText = () => tuned("process.maxText", MAX_TEXT);
  const isWinWebView = () => typeof window.chrome?.webview !== "undefined" || typeof window.webkit?.messageHandlers !== "undefined" || ["windows", "macos"].includes(document.documentElement.dataset?.pinkiePlatform);
  const confettiRatio = () => isWinWebView() ? 1 : (window.PinkieTuning ? window.PinkieTuning.pixelRatio(Infinity) : devicePixelRatio);
  const STICKER = (state) => `/laolao-pinkie-status-${state}.png`;
  const PHRASE = {
    thinking: "碧琪在动小脑瓜…", working: "碧琪在抛气球干活…", writing: "碧琪在比划着回你…",
    asking: "碧琪在等你点头…", done: "完成啦！", oops: "这一轮停下来了，做到一半的记录都留着",
  };
  ["thinking", "working", "writing", "asking", "done", "oops"].forEach((state) => { new Image().src = STICKER(state); });
  const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
  const el = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  // A plain timer/typing update need not remove and insert a new DOM child.
  function writeLabel(node, value) {
    const text = node.firstChild;
    if (value && text?.nodeType === 3 && !text.nextSibling) text.data = value;
    else node.textContent = value;
  }
  const normKey = (k) => (k === "main" ? "agent:main:main" : String(k || ""));
  const sessionKey = () => { const url = new URL(location.href), mode = document.documentElement?.getAttribute?.("data-laolao-mode") || "chat";
    const raw = url.searchParams.get("session") || document.querySelector(".sidebar-recent-session--active[data-session-key]")?.dataset?.sessionKey || document.querySelector("openclaw-chat-pane")?.state?.sessionKey || document.querySelector("openclaw-app-shell")?.context?.gateway?.snapshot?.sessionKey || "";
    return normKey(raw) || (/^\/(?:chat(?:\/|$)|$)/.test(url.pathname) ? `agent:${/^(?:project|thinking|learning|unrestricted|metre)$/.test(mode) ? mode : "main"}:main` : "");
  };
  // Every mode uses the same per-burst presentation; never gate on mode name.
  const segmentedAllowed = () => true;
  const publishRunState = (key, active) => {
    if (!key) return;
    const runs = window.__pinkieActiveChatRuns instanceof Map ? window.__pinkieActiveChatRuns : (window.__pinkieActiveChatRuns = new Map());
    if (runs.get(key) === active) return;
    runs.set(key, active); rerender();
  };
  const duration = (ms) => {
    const seconds = Math.max(1, Math.round(ms / 1000));
    if (seconds < 60) return `${seconds} 秒`;
    const rest = seconds % 60;
    return rest ? `${Math.floor(seconds / 60)} 分 ${rest} 秒` : `${Math.floor(seconds / 60)} 分钟`;
  };
  // ---------- recorded thinking, per card ----------
  let store = {};
  try { store = JSON.parse(localStorage.getItem(STORE) || "{}") || {}; } catch { store = {}; }
  const keep = window.__pinkieProcessKeep instanceof Set ? window.__pinkieProcessKeep : new Set();
  window.__pinkieProcessKeep = keep;
  for (const key of Object.keys(store)) keep.add(key);
  const processCards = new Map(), processCardKeys = new WeakMap(), dirtyCards = new Set(), openedThoughts = new Set();
  const TYPE_CPS = 120, TYPE_MIN = 500, TYPE_MAX = 2500, TYPE_HOLD = 1800;
  const holdFor = (ep) => TYPE_HOLD + Math.min(1800, Math.max(0, ep.text.length - 300) / 3);
  const typing = new Map(); let typingFrame = false;
  const typedLength = (t, now) => t.from + (t.to - t.from) * Math.min(1, Math.max(0, (now - t.start) / (t.dur || 1)));
  function typeOut(key, before, length) {
    const now = performance.now(), current = typing.get(key);
    const from = current ? Math.min(typedLength(current, now), before) : before;
    typing.set(key, {from: reduced() ? length : from, to: length, start: now,
      dur: reduced() ? 0 : Math.min(TYPE_MAX, Math.max(TYPE_MIN, (length - from) / TYPE_CPS * 1000)), doneAt: 0});
  }
  let saveTimer = 0;
  const save = () => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      const keys = Object.keys(store).sort((a, b) => (store[b].at || 0) - (store[a].at || 0));
      for (const key of keys.slice(maxCards())) { delete store[key]; keep.delete(key); }
      try { localStorage.setItem(STORE, JSON.stringify(store)); } catch {}
    }, 400);
  };
  // Re-run the native projection so a kept card for a plain answer appears.
  const rerender = () => { try { document.querySelector("openclaw-chat-pane")?.requestUpdate?.(); } catch {} };
  // ---------- the live run ----------
  // boundaryAt: turn start or last tool result, so single-chunk thoughts keep real wait time.
  const run = {session: "", key: "", state: "", startedAt: 0, thinkingSince: 0, boundaryAt: 0, boundaryToolId: "", buffer: "", doneKey: "", doneAt: 0, doneMs: 0, oops: new Map(), confetti: "", migrate: null};
  const INTERNAL_USER = /^(?:A background task completed|<<<BEGIN_OPENCLAW_INTERNAL|\[pinkie-|\u2063|\[chat\.history omitted|\[System\])/;
  const msgText = (m) => typeof m?.content === "string" ? m.content : Array.isArray(m?.content) ? m.content.map(p => p?.text || "").join("") : "";
  // Live final WS messages lack __openclaw.recordTimestampMs (only chat.history sets it), so stamp it on the trailing assistant message.
  function stampTurnDuration() {
    const doneAt = run.doneAt;
    if (!doneAt || Date.now() - doneAt > 15000) return false;
    const key = sessionKey();
    if (run.session && key && run.session !== key) return false;
    const msgs = document.querySelector("openclaw-chat-pane")?.state?.chatMessages;
    if (!Array.isArray(msgs) || !msgs.length) return false;
    let userIdx = -1;
    for (let i = msgs.length - 1; i >= 0; i -= 1) {
      if (String(msgs[i]?.role || "").toLowerCase() === "user" && !INTERNAL_USER.test(msgText(msgs[i]).trim())) { userIdx = i; break; }
    }
    const lastAsst = msgs.slice(userIdx + 1).reverse().find(m => String(m?.role || "").toLowerCase() === "assistant");
    if (!lastAsst || Number(lastAsst.__openclaw?.recordTimestampMs) > 0) return false;
    const userTs = userIdx >= 0 ? Number(msgs[userIdx]?.timestamp) || 0 : 0;
    const minMs = Math.max(run.doneMs || 0, store[run.doneKey]?.ms || 0, store[run.key]?.ms || 0);
    if (!(minMs > 0) && !(userTs > 0 && doneAt > userTs)) return false;
    const stampAt = userTs > 0
      ? (doneAt > userTs && doneAt - userTs <= minMs + 10000 ? Math.max(doneAt, userTs + minMs) : userTs + minMs)
      : Math.max(doneAt, (Number(lastAsst.timestamp) || 0) + minMs);
    if (!(stampAt > (Number(lastAsst.timestamp) || 0))) return false;
    try { lastAsst.__openclaw = {...(lastAsst.__openclaw || {}), recordTimestampMs: stampAt}; return true; } catch { return false; }
  }
  function syncSummaryDuration(card) {
    if (card.querySelector('details.pinkie-process[data-live="1"]')) return;
    const meta = card.querySelector(".pinkie-process__meta")?.textContent?.replace(/\s+/g, " ").trim() || "";
    if (!meta || !/用时/.test(meta) || /中断|失败|出错/.test(meta)) return;
    const lab = card.querySelector('.cle-status[data-kind="done"]');
    const em = lab?.querySelector("em");
    if (!em || em.textContent === meta) return;
    writeLabel(em, meta); if (em.parentElement) em.parentElement.hidden = false;
    const right = lab.querySelector("i"); if (right && right.textContent) right.textContent = "";
  }
  const liveCardKey = () => {
    const known = processCards.get(run.key);
    if (known?.isConnected && known.dataset.pinkieProcess === run.key
        && known.querySelector('details.pinkie-process[data-live="1"]')) return run.key;
    let key = "";
    for (const [id, card] of processCards) {
      if (card.isConnected && card.querySelector('details.pinkie-process[data-live="1"]')) key = id;
    }
    return key;
  };
  const resolveKey = () => {
    const key = liveCardKey();
    if (key && key !== run.key) {
      // Carry current thought and transient state across optimistic → durable swap of the same run.
      const oldKey = run.key, previous = oldKey && store[oldKey];
      const oldRun = processCards.get(oldKey)?.dataset.pinkieRun || "";
      const newRun = processCards.get(key)?.dataset.pinkieRun || "";
      const sameRun = !oldRun || !newRun || oldRun === newRun;
      if (sameRun && run.startedAt && run.session === sessionKey() && previous?.text && !store[key]?.text) {
        store[key] = {...previous, eps: previous.eps?.map(ep => ({...ep})),
          turn: {session: run.session, id: key.startsWith('pinkie:process:' + run.session + ':') ? key.slice(('pinkie:process:' + run.session + ':').length) : ''}};
        keep.add(key);
        episodesOf(previous).forEach((_, index) => {
          const from = epKey(oldKey, index), to = epKey(key, index);
          if (typing.has(from)) { typing.set(to, typing.get(from)); typing.delete(from); }
          if (openedThoughts.has(from)) { openedThoughts.add(to); openedThoughts.delete(from); }
        });
        save();
      }
      run.key = key;
      if (run.buffer) { appendThinking(run.buffer); run.buffer = ""; }
    }
    return run.key;
  };
  // v12: each thinking burst is its own episode anchored before row #anchor (or tail until that row exists).
  const epKey = (key, index) => `${key}#${index}`;
  const episodesOf = (record) => !segmentedAllowed() && record?.text
    ? [{text: record.text, ms: record.ms || 0, anchor: 0, legacy: true}]
    : Array.isArray(record?.eps) && record.eps.length ? record.eps
    : record?.text ? [{text: record.text, ms: record.ms || 0, anchor: 0, legacy: true}] : [];
  const overflowCount = (node) => node?.matches?.(".chat-timeline-overflow")
    ? Number(/\d+/.exec(node.querySelector("summary")?.textContent || "")?.[0]) || 0 : 0;
  function rowAnchor(key) {
    const card = processCards.get(key);
    const projectedCount = card?.dataset?.pinkieRowCount;
    if (projectedCount !== undefined && Number.isFinite(Number(projectedCount))) return Number(projectedCount);
    const rows = card?.querySelector?.(".pinkie-process__rows");
    if (!rows) return null;
    const kids = [...rows.children], hidden = overflowCount(kids[0]);
    return hidden ? kids.length - 1 + hidden : kids.length;
  }
  function appendThinking(text) {
    const key = resolveKey();
    if (!key) { run.buffer = (run.buffer + text).slice(-maxText()); return; }
    const record = store[key] || (store[key] = {text: "", ms: 0, count: 0, at: Date.now()});
    const s = sessionKey(), p = 'pinkie:process:' + s + ':'; record.turn = {session: s, id: key.startsWith(p) ? key.slice(p.length) : ''};
    if (!segmentedAllowed()) {
      if (!run.thinkingSince) {
        run.thinkingSince = run.boundaryAt || Date.now(); record.count += 1;
        if (record.text) record.text += "\n\n";
      }
      const before = record.text.length, combined = record.text + text;
      const dropped = Math.max(0, combined.length - maxText()), id = epKey(key, 0), previous = typing.get(id);
      if (previous && dropped) { previous.from = Math.max(0, previous.from - dropped); previous.to = Math.max(0, previous.to - dropped); }
      record.text = combined.slice(-maxText());
      typeOut(id, Math.max(0, before - dropped), record.text.length);
      record.at = Date.now(); keep.add(key); save();
      return;
    }
    if (!Array.isArray(record.eps)) record.eps = record.text ? [{text: record.text, ms: record.ms || 0, anchor: 0, legacy: true}] : [];
    if (!run.thinkingSince || !record.eps.length) { // 新卡（在跑时再发一句开的另一轮）还没有段落时也先开一段，否则下面 ep 是 undefined
      run.thinkingSince = run.boundaryAt || Date.now(); record.count += 1;
      if (record.text) record.text += "\n\n";
      record.eps.push({text: "", ms: 0, anchor: rowAnchor(key),
        ...(run.boundaryToolId ? {afterTool: run.boundaryToolId, pendingTool: true} : {})});
    }
    const index = record.eps.length - 1, ep = record.eps[index], before = ep.text.length;
    ep.text += text;
    record.text = (record.text + text).slice(-maxText());
    // Older bursts give up their text first; the live one is trimmed last.
    let over = record.eps.reduce((sum, item) => sum + item.text.length, 0) - maxText();
    for (const item of record.eps) {
      if (over <= 0 || item === ep) break;
      const cut = Math.min(over, item.text.length);
      item.text = item.text.slice(cut); over -= cut;
    }
    const dropped = Math.max(0, over);
    if (dropped) ep.text = ep.text.slice(dropped);
    const id = epKey(key, index), previous = typing.get(id);
    if (previous && dropped) { previous.from = Math.max(0, previous.from - dropped); previous.to = Math.max(0, previous.to - dropped); }
    typeOut(id, Math.max(0, before - dropped), ep.text.length);
    record.at = Date.now();
    if (!keep.has(key)) keep.add(key);
    const card = processCards.get(key);
    if (card) markThinkingPresence(card);
    save();
  }
  function stopThinking() {
    if (!run.thinkingSince) return;
    const record = store[run.key];
    const spent = Date.now() - run.thinkingSince;
    if (record) { record.ms += spent; const ep = segmentedAllowed() && record.eps?.at(-1); if (ep) ep.ms += spent; save(); }
    run.thinkingSince = 0;
    // A stream may have finished drawing while the model was still thinking.
    // Its one-second reading hold starts after thinking stops, never before.
    const t = record ? typing.get(epKey(run.key, segmentedAllowed() && record.eps?.length ? record.eps.length - 1 : 0)) : null;
    if (t) t.doneAt = 0;
  }
  function setState(state) {
    run.state = state;
    if (state !== "thinking") stopThinking();
    schedule();
  }
  window.addEventListener("pinkie:gateway-event", (event) => {
    const {event: name, payload} = event.detail || {};
    if (!payload) return;
    const key = sessionKey();
    const own = !payload.sessionKey || normKey(payload.sessionKey) === key;
    if (name === "agent" || name === "session.tool") {
      if (!own) return;
      const data = payload.data || {};
      if (payload.stream === "lifecycle") {
        if (data.phase === "start") {
          if (run.state !== "asking" || run.session !== key) {
            stopThinking();
            Object.assign(run, {session: key, key: "", startedAt: Date.now(), boundaryAt: Date.now(), boundaryToolId: "", thinkingSince: 0, buffer: "", doneAt: 0, doneMs: 0, confetti: "", migrate: null});
            run.oops.clear();
          }
          publishRunState(key, true);
          setState("thinking");
        } else if (data.phase === "end" || data.phase === "error") {
          const aborted = data.aborted === true || /abort|error/i.test(String(data.stopReason || ""));
          finish(aborted || data.phase === "error" ? "oops" : "done");
        }
        return;
      }
      // A page opened mid-run missed lifecycle.start. Adopt its first actual
      // content/tool event so lifecycle.end can clear the live card normally.
      if (!run.startedAt && Date.now() - run.doneAt > 3000
          && ["thinking", "assistant", "tool"].includes(payload.stream)) {
        Object.assign(run, {session: key, key: "", startedAt: Date.now(), boundaryAt: Date.now(), boundaryToolId: "",
          thinkingSince: 0, buffer: "", migrate: null});
        publishRunState(key, true);
      }
      if (payload.stream === "thinking") {
        const text = String(data.delta ?? data.text ?? "");
        if (text) { if (run.state !== "thinking") setState("thinking"); appendThinking(text); schedule(); }
        return;
      }
      if (payload.stream === "assistant") { if (run.state !== "asking") setState("writing"); return; }
      if (payload.stream === "tool") {
        if (data.phase === "start") setState(data.name === "ask_user" ? "asking" : "working");
        else if (data.phase === "result") {
          run.boundaryAt = Date.now();
          run.boundaryToolId = String(data.toolCallId || data.tool_call_id || data.callId || "");
          if (run.state === "working") setState("thinking");
        }
      }
      return;
    }
    if (/^(?:exec|plugin)\.approval\.requested$/.test(String(name))) { if (own) setState("asking"); return; }
    if (/^(?:exec|plugin)\.approval\.resolved$/.test(String(name))) { if (own && run.state === "asking") setState("working"); return; }
    if (name === "chat" && own && ["aborted", "error"].includes(payload.state)) finish("oops");
    else if (name === "chat" && own && payload.state === "final" && (run.startedAt || (run.doneAt && Date.now() - run.doneAt <= 15000))) {
      const now = Date.now(), liveMs = Math.max(run.startedAt ? Math.max(0, now - run.startedAt) : run.doneMs || 0, (store[run.key || run.doneKey]?.ms || 0) + (run.thinkingSince ? Math.max(0, now - run.thinkingSince) : 0));
      run.doneAt = now; if (liveMs > run.doneMs) run.doneMs = liveMs;
      const sync = () => { if (stampTurnDuration()) rerender(); schedule(); };
      Promise.resolve().then(sync); setTimeout(sync, 0); setTimeout(sync, 80);
    }
  });
  function finish(state) {
    if (!run.startedAt && state === "done") return;
    resolveKey();
    stopThinking();
    // A typewriter that finished while the model kept streaming is only holding; settle it now or the label stays 正在思考.
    if (run.key) for (const [id, t] of typing) if (id.startsWith(run.key + "#") && typedLength(t, performance.now()) >= t.to) typing.delete(id);
    if (run.key) run.migrate = {from: run.key, session: sessionKey(), until: Date.now() + 20000};
    if (state === "oops" && run.key) run.oops.set(run.key, Date.now());
    publishRunState(run.session, false);
    const doneAt = Date.now();
    run.doneMs = Math.max(run.doneMs || 0, run.startedAt ? Math.max(0, doneAt - run.startedAt) : 0, store[run.key]?.ms || 0);
    run.state = state; run.doneKey = run.key; run.doneAt = doneAt; run.startedAt = 0;
    const stamped = stampTurnDuration();
    schedule();
    if (stamped || (run.key && store[run.key])) rerender();
  }
  // Lit owns the slots; this script only owns the boxes inside them.
  function hydrate(slot) {
    const key = slot.dataset.pinkieThinking || "";
    let record = store[key];
    if (!record?.text) {
      const legacy = slot.pinkieLegacyKey || '';
      const previous = store[legacy] || store[legacy.replace('pinkie:process:', 'pinkie:process:' + sessionKey() + ':')]
        || Object.values(store).find(record => record.turn?.id && key === 'pinkie:process:' + record.turn.session + ':' + record.turn.id);
      if (previous?.text) { record = store[key] = {...previous}; keep.add(key); save(); }
    }
    const history = segmentedAllowed() && Array.isArray(slot.pinkieHistorySegments) ? slot.pinkieHistorySegments.filter(ep => ep?.text) : [];
    if (!record?.text && (history.length || slot.pinkieHistoryThinking)) {
      const text = history.length ? history.map(ep => ep.text).join("\n\n") : String(slot.pinkieHistoryThinking);
      record = store[key] = {text: text.slice(-maxText()), ms: 0, count: history.length || 1,
        ...(history.length ? {eps: history.map(ep => ({text: ep.text, ms: 0, anchor: ep.anchor}))} : {}),
        at: Date.now(), fromHistory: true};
      const s = sessionKey(), p = 'pinkie:process:' + s + ':'; record.turn = {session: s, id: key.startsWith(p) ? key.slice(p.length) : ''};
      keep.add(key); save();
    }
    const anchors = slot.pinkieToolAnchors || {};
    let resolved = false;
    for (const ep of record?.eps || []) {
      if (ep.pendingTool && Object.prototype.hasOwnProperty.call(anchors, ep.afterTool)) {
        ep.anchor = anchors[ep.afterTool]; ep.pendingTool = false; resolved = true;
      }
    }
    if (resolved) save();
    // The final history may know row positions more accurately than a live DOM
    // snapshot. Match every episode first; never rewrite an old combined entry.
    if (!run.startedAt && history.length && Array.isArray(record?.eps)
        && history.length === record.eps.length
        && history.every((ep, i) => !record.eps[i].legacy && String(ep.text).trim() === String(record.eps[i].text).trim())) {
      let changed = false;
      history.forEach((ep, i) => { if (record.eps[i].anchor !== ep.anchor) { record.eps[i].anchor = ep.anchor; changed = true; } });
      if (changed) save();
    }
    return record;
  }
  function placeFor(card, slot, ep) {
    if (ep.pendingTool) return [...card.querySelectorAll('[data-pinkie-thinking]')]
      .find(node => node.dataset.pinkieThinkingTail === "1") || slot;
    if (ep.legacy || !ep.anchor) return slot;
    const slots = [...card.querySelectorAll('[data-pinkie-thinking]')];
    const target = slots.find(node => Number(node.dataset.pinkieThinkingSeg) === ep.anchor);
    if (target) return target;
    const count = Number(card.dataset.pinkieRowCount);
    if (!Number.isFinite(count)) return slot; // compatible with an older renderer
    const tail = slots.find(node => node.dataset.pinkieThinkingTail === "1") || slot;
    if (ep.anchor >= count) return tail;
    // The matching row can be inside the native "前面还有 N 步" overflow.
    // Dropping the episode there made a later thinking burst disappear
    // entirely. Keep it visible at the next displayed row, or at the tail.
    const later = slots
      .filter(node => Number(node.dataset.pinkieThinkingSeg) > ep.anchor)
      .sort((a, b) => Number(a.dataset.pinkieThinkingSeg) - Number(b.dataset.pinkieThinkingSeg))[0];
    return later || tail;
  }
  function renderThinking(slot) {
    if (slot.dataset.pinkieThinkingTail === "1" || Number(slot.dataset.pinkieThinkingSeg || 0) !== 0) return;
    const card = slot.closest?.(".chat-group--process[data-pinkie-process]");
    const key = slot.dataset.pinkieThinking || "";
    const record = hydrate(slot);
    const eps = episodesOf(record);
    const lastIndex = eps.length - 1;
    const wanted = new Set();
    const placements = [];
    eps.forEach((ep, index) => {
      if (!ep.text) return;
      const target = card ? placeFor(card, slot, ep) : slot;
      if (!target) return;
      wanted.add(epKey(key, index));
      placements.push([target, index, ep]);
    });
    const owned = card ? [...card.querySelectorAll(".pinkie-thinking[data-pinkie-ep]")] : [...slot.querySelectorAll(".pinkie-thinking")];
    const stale = owned.filter(box => !wanted.has(box.dataset.pinkieEp));
    const boxes = new Map(owned.map(box => [box.dataset.pinkieEp, box]));
    const moves = [];
    for (const [target, index] of placements) {
      const id = epKey(key, index), box = boxes.get(id);
      if (!box || box.parentNode !== target) moves.push([target, id]);
    }
    // Anything that adds, moves or removes a box keeps the reader's place.
    if (stale.length || moves.length) {
      preserveSlot(slot, () => {
        const tops = owned.map(box => box.querySelector(".pinkie-thinking__body")).map(body => [body, body?.scrollTop]);
        stale.forEach(box => box.remove());
        for (const [, id] of moves) if (!boxes.has(id)) boxes.set(id, createBox(slot, id));
        // Bursts that share a place keep their order. A place that is already right stays untouched: putting
        // its boxes back replays their entrance and has every watcher read them again, more on every step.
        const places = new Map();
        for (const [target, index] of placements) places.set(target, [...(places.get(target) || []), boxes.get(epKey(key, index))]);
        const settled = (target, list) => { const shown = [...target.children].slice(-list.length); return list.every((box, at) => shown[at] === box); };
        for (const [target, list] of places) if (!settled(target, list)) target.append(...list);
        for (const [body, top] of tops) if (top) body.scrollTop = top; // re-appending a box rewinds it to its first line
      });
    }
    for (const [target, index, ep] of placements) {
      const box = target.querySelector(`:scope > [data-pinkie-ep="${CSS.escape(epKey(key, index))}"]`);
      if (box) updateBox(slot, box, key, index, ep, record, index === lastIndex);
    }
  }
  function createBox(slot, id) {
    const box = el("div", "pinkie-thinking");
    box.dataset.pinkieEp = id;
    const head = el("button", "pinkie-thinking__head"); head.type = "button";
    head.append(el("span", "pinkie-thinking__chev", "›"), el("span", "pinkie-thinking__label"));
    const body = el("div", "pinkie-thinking__body");
    body.id = "pinkie-thought-" + id.replace(/[^a-zA-Z0-9_-]/g, "_");
    head.setAttribute("aria-controls", body.id);
    head.addEventListener("click", () => {
      preserveSlot(slot, () => {
        if (openedThoughts.has(id)) openedThoughts.delete(id); else openedThoughts.add(id);
        box.dataset.pinkieFollow = "1";
        if (slot.isConnected) renderThinking(slot);
      });
    });
    const stopFollow = () => { box.dataset.pinkieFollow = "0"; };
    body.addEventListener("wheel", stopFollow, {passive: true});
    body.addEventListener("touchmove", stopFollow, {passive: true});
    body.append(el("div", "pinkie-thinking__text"));
    box.append(head, body);
    const t = typing.get(id);
    if (t && t.to > t.from) box.classList.add("is-entering");
    return box;
  }
  const pendingScrollShells = new Set(); let scrollFlushTimer = 0;
  function flushThinkingScrolls() { scrollFlushTimer = 0; for (const s of pendingScrollShells) if (s?.isConnected) s.scrollTop = s.scrollHeight; pendingScrollShells.clear(); }
  function queueThinkingScroll(shell, immediate) {
    if (!shell) return;
    pendingScrollShells.add(shell);
    if (immediate) { if (scrollFlushTimer) { clearTimeout(scrollFlushTimer); scrollFlushTimer = 0; } scrollFlushTimer = setTimeout(flushThinkingScrolls, 0); }
    else if (!scrollFlushTimer) scrollFlushTimer = setTimeout(flushThinkingScrolls, 120);
  }
  function updateBox(slot, box, key, index, ep, record, last) {
    const id = epKey(key, index), thinking = Boolean(last && run.thinkingSince && run.key === key), now = performance.now(), t = typing.get(id);
    const typed = t ? Math.min(ep.text.length, Math.floor(typedLength(t, now))) : ep.text.length, isTyping = typed < ep.text.length;
    if (t && !isTyping && !t.doneAt) { t.doneAt = now; setTimeout(schedule, holdFor(ep) + 20); }
    const holding = Boolean(t && !isTyping && now - t.doneAt < holdFor(ep));
    if (t && !isTyping && !holding && !thinking) typing.delete(id);
    if (isTyping) typingFrame = true;
    const live = thinking || isTyping || holding, opened = openedThoughts.has(id);
    if (isTyping && t && t.lastPaint && now - t.lastPaint < 32 && box.classList.contains("is-live") === live && box.classList.contains("is-typing") === isTyping && box.classList.contains("is-open") === opened) return;
    if (t) t.lastPaint = now;
    if (box.classList.contains("is-live") !== live && !live) preserveSlot(slot, () => box.classList.remove("is-live"));
    if (box.classList.contains("is-live") !== live) box.classList.toggle("is-live", live);
    if (box.classList.contains("is-typing") !== isTyping) box.classList.toggle("is-typing", isTyping);
    if (box.classList.contains("is-open") !== opened) box.classList.toggle("is-open", opened);
    const head = box.querySelector(".pinkie-thinking__head"), expanded = String(live || opened);
    if (head.getAttribute("aria-expanded") !== expanded) head.setAttribute("aria-expanded", expanded);
    const label = box.querySelector(".pinkie-thinking__label"), ms = (ep.legacy ? record.ms : ep.ms) + (thinking ? Date.now() - run.thinkingSince : 0);
    const text = live ? `正在思考 · ${Math.round(ms / 1000)}s` : `思考了 ${duration(ms || 1000)}${ep.legacy && record.count > 1 ? ` · ${record.count} 次` : ""}`;
    if (label.textContent !== text) writeLabel(label, text);
    const body = box.querySelector(".pinkie-thinking__text");
    const visibleText = isTyping ? ep.text.slice(0, typed) : ep.text;
    const changed = body.textContent !== visibleText;
    if (changed) writeLabel(body, visibleText);
    const shell = box.querySelector(".pinkie-thinking__body");
    if (live && !opened && changed && box.dataset.pinkieFollow !== "0") queueThinkingScroll(shell, !isTyping);
  }

  function renderStatus(slot) {
    const key = slot.dataset.pinkieStatus || "";
    const live = slot.dataset.live === "1" && (!run.startedAt || run.key === key || !run.key);
    const recentDone = run.doneKey === key && run.state === "done" && Date.now() - run.doneAt < 2800;
    const oops = run.oops.has(key);
    const restoredState = slot.dataset.state === "oops" ? "oops" : "";
    const state = oops ? "oops" : recentDone ? "done"
      : live ? (run.state || "thinking") : restoredState;
    if (!state) {
      const pill = slot.querySelector(".pinkie-status");
      if (pill && !pill.classList.contains("is-gone")) {
        pill.classList.add("is-gone");
        setTimeout(() => { if (pill.classList.contains("is-gone")) preserveSlot(slot, () => pill.remove()); }, 450);
      }
      return;
    }
    let pill = slot.querySelector(".pinkie-status:not(.is-gone)");
    if (!pill) {
      pill = el("div", "pinkie-status");
      const face = el("span", "pinkie-status__face");
      pill.append(face, el("span", "pinkie-status__phrase"), el("span", "pinkie-status__time"));
      slot.replaceChildren(pill);
    }
    if (pill.dataset.state !== state) {
      pill.dataset.state = state;
      const face = pill.querySelector(".pinkie-status__face");
      const old = face.querySelector("img.is-current");
      const img = el("img", "is-current is-in"); img.src = STICKER(state); img.alt = "";
      face.append(img);
      requestAnimationFrame(() => img.classList.remove("is-in"));
      if (old) { old.classList.remove("is-current"); old.classList.add("is-out"); setTimeout(() => old.remove(), 380); }
      const phrase = pill.querySelector(".pinkie-status__phrase");
      writeLabel(phrase, PHRASE[state]);
      phrase.classList.toggle("is-shimmer", state !== "done" && state !== "oops");
      if (state === "done" && run.confetti !== key) { run.confetti = key; setTimeout(() => burst(face), 140); }
    }
    const time = pill.querySelector(".pinkie-status__time");
    const seconds = run.startedAt ? Math.round((Date.now() - run.startedAt) / 1000) : 0;
    const nextTime = state === "done" || state === "oops" || !run.startedAt ? "" : `${seconds}s`;
    if (time.textContent !== nextTime) writeLabel(time, nextTime);
  }

  // The v8 thought cache follows the same completed card when native history
  // replaces it with an orphan reply. Never migrate across a session/new run.
  function migrateThinking() {
    const move = run.migrate;
    if (!move) return;
    if (Date.now() > move.until || sessionKey() !== move.session || run.startedAt) { run.migrate = null; return; }
    const cards = [...processCards.values()].filter(card => card.isConnected);
    if (cards.some(card => card.dataset.pinkieProcess === move.from)) return;
    const card = cards.at(-1), key = card?.dataset.pinkieProcess || '';
    const record = store[move.from];
    if (!key || key === move.from || !record?.text) return;
    const history = String(card.querySelector('[data-pinkie-thinking]')?.pinkieHistoryThinking || '').trim();
    if (history && !record.text.includes(history)) { run.migrate = null; return; }
    store[key] = {...record, eps: record.eps?.map(ep => ({...ep}))};
    keep.add(key);
    episodesOf(record).forEach((_, index) => {
      const from = epKey(move.from, index), to = epKey(key, index);
      if (typing.has(from)) { typing.set(to, typing.get(from)); typing.delete(from); }
      if (openedThoughts.has(from)) { openedThoughts.add(to); openedThoughts.delete(from); }
    });
    if (run.doneKey === move.from) run.doneKey = key;
    if (run.oops.has(move.from)) run.oops.set(key, run.oops.get(move.from));
    run.migrate = null;
    save();
  }

  // Plan B: cards are keyed by run id now. A thought saved under the old
  // position key moves once to the run key; one that matches nothing stays.
  function adoptPrior(card, key) {
    const prior = card.dataset.pinkiePrior || "";
    if (!prior || prior === key || !store[prior] || store[key]) return;
    store[key] = {...store[prior], eps: store[prior].eps?.map(ep => ({...ep})), run: card.dataset.pinkieRun || ""};
    delete store[prior];
    keep.delete(prior);
    keep.add(key);
    save();
  }

  let scrollHoldSeq = 0;
  // Keep the scroll position anchored when an injected card resizes while not at bottom.
  function preserveSlot(slot, change) {
    const pane = slot.closest?.('openclaw-chat-pane'), viewport = window.__pinkieChatViewport, isNative = Boolean(pane?.querySelector?.('.chat-thread-inner--virtual'));
    const thread = slot.closest?.('.chat-thread') || pane?.querySelector?.('.chat-thread') || document.querySelector('.chat-thread');
    // At the live edge the native viewport already captures and restores the anchor.
    // Reuse that pending capture instead of forcing a second layout before it.
    if (!isNative && viewport?.preserve && pane?.state?.chatUserNearBottom === true &&
        !pane.state.chatFollowLocked && ['windows', 'macos'].includes(document.documentElement?.dataset?.pinkiePlatform)) {
      return viewport.preserve(pane, change);
    }
    if (!thread || !thread.dataset || thread.scrollHeight - thread.scrollTop - thread.clientHeight <= 2) {
      return viewport?.preserve && !isNative ? viewport.preserve(pane, change) : change();
    }
    const top = thread.scrollTop, token = String(++scrollHoldSeq);
    thread.dataset.pinkieHold = token;
    const result = viewport?.preserve && !isNative ? viewport.preserve(pane, change) : change();
    thread.scrollTop = top;
    requestAnimationFrame(() => {
      if (thread.isConnected) thread.scrollTop = top;
      setTimeout(() => { if (thread.dataset.pinkieHold === token) delete thread.dataset.pinkieHold; }, 800);
    });
    return result;
  }

  let frame = 0;
  function markThinkingPresence(card) {
    const key = card?.dataset?.pinkieProcess || "";
    const record = key ? store[key] : null;
    const has = !!record && (
      String(record.text || "").trim().length > 0
      || (Array.isArray(record.eps) && record.eps.some(ep => String(ep?.text || "").trim().length > 0))
    );
    const details = card?.querySelector?.("details.pinkie-process");
    if (details?.dataset) {
      if (has) { if (details.dataset.pinkieHasThinking !== "1") details.dataset.pinkieHasThinking = "1"; }
      else if ("pinkieHasThinking" in details.dataset) delete details.dataset.pinkieHasThinking;
    }
  }
  // Older cards are projected as a summary-only shell; Lit removes their row
  // slots after the run is no longer live. Keep the recorded thought readable
  // by giving that shell one injection-owned slot after the summary.
  function ensureFallbackSlot(card) {
    const key = card?.dataset?.pinkieProcess || "";
    const details = key && store[key] ? card.querySelector("details.pinkie-process") : null;
    if (!details) return;
    // Skip when core folded a finished run into one line (pinkieRows) or owns a thinking slot.
    if ((details.dataset.pinkieRows && !details.open) || [...card.querySelectorAll("[data-pinkie-thinking]")].some(node => !node.classList.contains("pinkie-thinking-fallback"))) {
      details.querySelector(".pinkie-thinking-fallback")?.remove();
      return;
    }
    if (details.querySelector(".pinkie-thinking-fallback")) return;
    const slot = el("div", "pinkie-thinking-fallback");
    slot.dataset.pinkieThinking = key;
    slot.dataset.pinkieThinkingSeg = "0";
    details.append(slot);
  }
  function markCard(card) {
    if (!card?.matches?.('.chat-group--process[data-pinkie-process]')) return false;
    const key = card.dataset.pinkieProcess;
    const previous = processCardKeys.get(card);
    if (previous && previous !== key && processCards.get(previous) === card) processCards.delete(previous);
    processCardKeys.set(card, key); processCards.set(key, card);
    markThinkingPresence(card);
    ensureFallbackSlot(card);
    adoptPrior(card, key);
    dirtyCards.add(card);
    return true;
  }
  function indexCards(root) {
    if (!root) return false;
    let found = markCard(root);
    if (root.querySelectorAll) for (const node of root.querySelectorAll('.chat-group--process[data-pinkie-process]')) if (markCard(node)) found = true;
    return found;
  }
  function markCurrent() {
    const card = processCards.get(run.key || run.doneKey);
    if (card) dirtyCards.add(card);
  }
  function schedule() {
    markCurrent();
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0; typingFrame = false;
      if (run.startedAt) resolveKey();
      if (!run.startedAt && run.doneAt && stampTurnDuration()) rerender();
      migrateThinking();
      const changed = [...dirtyCards]; dirtyCards.clear();
      for (const card of changed) {
        if (!card.isConnected) continue;
        card.querySelectorAll('[data-pinkie-thinking]').forEach(renderThinking);
        card.querySelectorAll('[data-pinkie-status]').forEach(renderStatus);
        syncSummaryDuration(card);
      }
      // Only the card whose thought is typing is dirtied for the next frame.
      if (typingFrame) schedule();
    });
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    schedule();
  });
  // Attribute changes are limited to the native run metadata, not our text.
  window.Pinkie?.domWatch?.createObserver(records => {
    window.Pinkie?.chatLive?.update(records);
    let changed = false;
    for (const record of records) {
      if (record.type === 'characterData') continue; // ink only; no changed cards
      if (record.type !== 'attributes' && record.target.closest?.('[data-pinkie-thinking], [data-pinkie-status]')) continue;
      const owner = record.target.closest?.('.chat-group--process[data-pinkie-process]');
      if (owner) { markCard(owner); changed = true; }
      for (const node of record.addedNodes || []) if (node && (node.nodeType === undefined || node.nodeType === 1) && indexCards(node)) changed = true;
      for (const node of record.removedNodes || []) {
        const removed = [];
        if (node.matches?.('.chat-group--process[data-pinkie-process]')) removed.push(node);
        removed.push(...(node.querySelectorAll?.('.chat-group--process[data-pinkie-process]') || []));
        for (const card of removed) if (processCards.get(card.dataset.pinkieProcess) === card && !card.isConnected) processCards.delete(card.dataset.pinkieProcess);
      }
    }
    if (changed) schedule();
  })?.watch(document.documentElement, {childList: true, characterData: true, attributes: true,
    attributeFilter: ['data-live', 'data-state', 'data-pinkie-process', 'data-pinkie-row-count', 'data-pinkie-thinking-seg', 'data-pinkie-history-revision']});
  indexCards(document);
  schedule();
  window.Pinkie?.domWatch?.poll(() => { if (run.startedAt || run.doneAt > Date.now() - 3200) schedule(); }, 250);

  let canvas = null, fitConfetti = null, parts = [], raf = 0, confettiSafety = 0;
  function releaseConfetti() {
    if (raf) { cancelAnimationFrame(raf); raf = 0; }
    if (confettiSafety) { clearTimeout(confettiSafety); confettiSafety = 0; }
    if (fitConfetti) { removeEventListener("resize", fitConfetti); fitConfetti = null; }
    parts = []; if (canvas) { canvas.width = 0; canvas.height = 0; canvas.remove(); canvas = null; }
  }
  function burst(anchor) {
    if (reduced() || !anchor?.isConnected) return;
    const rect = anchor.getBoundingClientRect(); if (!rect.width && !rect.height) return;
    if (!canvas) { canvas = el("canvas", "pinkie-confetti"); document.body.append(canvas); fitConfetti = () => { if (!canvas) return; const d = confettiRatio(); canvas.width = innerWidth * d; canvas.height = innerHeight * d; }; fitConfetti(); addEventListener("resize", fitConfetti); }
    const colors = ["#e94f91", "#69bdea", "#ffd84d", "#ff9cc6"];
    for (let index = 0, count = Math.max(1, Math.round(22 * tuned("effects.particles", 1))); index < count; index += 1) {
      const angle = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * 1.1, speed = 2 + Math.random() * 2.8;
      parts.push({x: rect.left + rect.width * 0.6, y: rect.top + 8, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed, r: Math.random() * 6, vr: (Math.random() - 0.5) * 0.3, w: 2.6 + Math.random() * 2.4, h: 4 + Math.random() * 3, c: colors[index % 4], life: 1});
    }
    if (confettiSafety) clearTimeout(confettiSafety); confettiSafety = setTimeout(releaseConfetti, 4000); if (!raf) raf = requestAnimationFrame(tick);
  }
  function tick() {
    if (!canvas) { raf = 0; return; }
    const ctx = canvas.getContext("2d"), d = canvas.width / Math.max(1, innerWidth);
    ctx.setTransform(d, 0, 0, d, 0, 0); ctx.clearRect(0, 0, innerWidth, innerHeight);
    parts = parts.filter((p) => p.life > 0);
    for (const p of parts) {
      p.vy += 0.08; p.vx *= 0.98; p.x += p.vx; p.y += p.vy; p.r += p.vr; p.life -= 0.014;
      ctx.save(); ctx.globalAlpha = Math.min(1, p.life * 1.5); ctx.translate(p.x, p.y); ctx.rotate(p.r); ctx.fillStyle = p.c;
      ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h * Math.abs(Math.cos(p.r * 2)) + 0.8); ctx.restore();
    }
    if (parts.length) raf = requestAnimationFrame(tick); else releaseConfetti();
  }
  setTimeout(rerender, 0);
  window.addEventListener("pinkie:session-selected", () => { typing.clear(); for (const [id, c] of processCards) if (!c.isConnected) processCards.delete(id); for (const c of dirtyCards) if (!c.isConnected) dirtyCards.delete(c); Object.assign(run, {key: "", startedAt: 0, thinkingSince: 0, doneAt: 0, doneMs: 0, buffer: "", state: "", migrate: null}); schedule(); });
  window.__laolaoProcessCard = {store, keep, run, schedule};
})();
