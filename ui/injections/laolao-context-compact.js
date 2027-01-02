/* Manual context compaction for every chat mode. Uses OpenClaw's native
   sessions.compact RPC directly, so no slash-command message appears in chat. */
(() => {
  "use strict";

  const BUTTON_CLASS = "laolao-context-compact-btn", POPOVER_ID = "laolao-context-compact-popover";
  const COMPACTION_STATE_PREFIX = "laolao.context-compaction.v1:", COMPACTION_COMPLETE_MS = 10_000, COMPACTION_MAX_AGE_MS = 15 * 60_000, LIVE_USAGE_GRACE_MS = 10_000;
  const SESSION_KEY_RE = /^agent:(main|project|thinking|learning|unrestricted|metre):/;
  let busy = false, popover = null, fetchSeq = 0, liveSeq = 0, skipNextChanged = false, liveTickTimer = 0;
  let usage = null, usageKey = "", usageFetchedAt = 0, usageRequest = null, sessionInfo = null;
  const noticeMotionObserver = typeof IntersectionObserver === "function" ? new IntersectionObserver((entries) => {
    for (const entry of entries) {
      entry.target.dataset.onscreen = entry.isIntersecting ? "1" : "0";
      entry.target.dataset.motion = !document.hidden && entry.isIntersecting ? "running" : "paused";
      window.Pinkie?.compactionGlyph?.setVisible(entry.target.querySelector(".laolao-compaction-notice__icon"),entry.target.dataset.motion==="running");
    }
  }, {threshold: 0}) : null;
  document.addEventListener("visibilitychange", () => {
    document.querySelectorAll(".laolao-compaction-notice").forEach((node) => {
      node.dataset.motion = !document.hidden && node.dataset.onscreen !== "0" ? "running" : "paused";
      window.Pinkie?.compactionGlyph?.setVisible(node.querySelector(".laolao-compaction-notice__icon"),node.dataset.motion==="running");
    });
  });

  const currentSessionKey = () => {
    const routed = new URLSearchParams(location.search).get("session") || "";
    if (SESSION_KEY_RE.test(routed)) return routed;
    const active = document.querySelector(".sidebar-recent-session--active[data-session-key]")?.dataset?.sessionKey;
    const nativeKey = active || document.querySelector("openclaw-chat-pane")?.state?.sessionKey || document.querySelector("openclaw-app-shell")?.context?.gateway?.snapshot?.sessionKey || "";
    return active || (SESSION_KEY_RE.test(nativeKey) ? nativeKey : "");
  };

  const toast = (message) => { const shared = window.__laolaoToast; if (typeof shared === "function") shared(message); else window.dispatchEvent(new CustomEvent("laolao:toast", {detail: {message}})); };
  const closePopover = () => { popover?.remove(); popover = null; document.querySelector(`.${BUTTON_CLASS}`)?.setAttribute("aria-expanded", "false"); };
  const formatTokens = (value) => { if (value == null || value === "") return ""; const number = Number(value); return Number.isFinite(number) ? Math.round(number).toLocaleString() : ""; };

  const contextCapacity = (session, defaults) => {
    if (session?.totalTokens == null) return null;
    const used = Number(session?.totalTokens);
    const limit = Number(session?.contextTokens || defaults?.contextTokens);
    if (!Number.isFinite(used) || used < 0 || !Number.isFinite(limit) || limit <= 0) return null;
    const percent = Math.min(100, Math.round(used / limit * 100));
    const sourceBudget = session?.pinkieCompactionBudget;
    const compactionBudget = sourceBudget
      && Number(sourceBudget.window) === limit
      && Number.isFinite(Number(sourceBudget.threshold))
      && Number.isFinite(Number(sourceBudget.triggerRatio))
      ? {window: Number(sourceBudget.window), threshold: Number(sourceBudget.threshold), triggerRatio: Number(sourceBudget.triggerRatio)}
      : null;
    return {used, limit, percent, approximate: session?.totalTokensFresh === false, compactionBudget};
  };

  // 整轮结束才会写回总数。运行中沿用每次 session.message / sessions.changed 的实时用量，防止旧回读覆盖。
  let liveUsage = null;
  const hasNum = (value) => value != null && value !== "" && Number.isFinite(Number(value));
  const promptTokensOf = (raw) => {
    if (!raw || typeof raw !== "object") return 0;
    const num = (value) => (Number.isFinite(Number(value)) && Number(value) > 0 ? Number(value) : 0);
    const input = num(raw.input ?? raw.inputTokens ?? raw.promptTokens ?? raw.prompt_tokens ?? raw.input_tokens);
    const cache = num(raw.cacheRead ?? raw.cache_read_input_tokens) + num(raw.cacheWrite ?? raw.cache_creation_input_tokens);
    if (input + cache > 0) return input + cache;
    const total = num(raw.total ?? raw.totalTokens ?? raw.total_tokens);
    const output = num(raw.output ?? raw.outputTokens ?? raw.completionTokens ?? raw.completion_tokens);
    return total > output ? total - output : 0;
  };
  const extractSessionPatch = (payload) => {
    const patch = payload?.session && typeof payload.session === "object" ? {...payload.session} : {};
    for (const k of ["totalTokens", "totalTokensFresh", "contextTokens", "pinkieCompactionBudget", "pinkieContextBreakdown", "hasActiveRun", "compactionCount", "modelProvider", "model"]) {
      if (patch[k] === undefined && payload?.[k] !== undefined) patch[k] = payload[k];
    }
    return Object.keys(patch).length ? patch : null;
  };
  // 运行中沿用实时数；结束瞬间若旧快照抢在写盘前到达，短窗内不回退并补拉直到新数落盘。
  const baseCompactionCountOf = (key, fallback = null) => { const raw = sessionInfo?.key === key ? sessionInfo.session?.compactionCount : null; return hasNum(raw) ? Number(raw) : fallback; };
  const isCompactedAfterLive = (key, session, live) => (live?.baseCompactionCount != null && hasNum(session?.compactionCount) && Number(session.compactionCount) > live.baseCompactionCount) || readCompactionState(key)?.phase === "complete";
  const withLiveUsage = (key, session, defaults) => {
    const capacity = contextCapacity(session, defaults);
    if (liveUsage?.key !== key) return capacity;
    const incoming = hasNum(session?.totalTokens) ? Number(session.totalTokens) : null, fresh = session?.totalTokensFresh !== false, compacted = isCompactedAfterLive(key, session, liveUsage);
    if (session?.hasActiveRun === true) {
      if (incoming != null && fresh && (incoming > liveUsage.used || compacted)) liveUsage = {key, used: incoming, at: Date.now(), baseCompactionCount: hasNum(session?.compactionCount) ? Number(session.compactionCount) : liveUsage.baseCompactionCount};
    } else if (compacted || (incoming != null && fresh && (incoming >= liveUsage.used || incoming === 0)) || Date.now() - liveUsage.at >= LIVE_USAGE_GRACE_MS) {
      liveUsage = null; return capacity;
    }
    const limit = Number(capacity?.limit || session?.contextTokens || defaults?.contextTokens);
    return contextCapacity({...(session || {}), totalTokens: liveUsage.used, contextTokens: limit, totalTokensFresh: true}, defaults) || capacity;
  };
  const syncLiveSession = (key, patch, forceActive = false) => {
    const prev = sessionInfo?.key === key ? sessionInfo.session : null;
    const defaults = sessionInfo?.key === key ? sessionInfo.result?.defaults : undefined;
    const session = {...(prev || {}), ...(patch || {}), ...(forceActive ? {hasActiveRun: true} : {})};
    if (!session.contextTokens && usage?.limit) session.contextTokens = usage.limit;
    const next = withLiveUsage(key, session, defaults);
    sessionInfo = {key, session, capacity: next, result: {defaults}};
    return next;
  };
  const applyLiveSnapshot = (key, patch, fromChanged = true, bumpLive = true) => {
    if (!key || key !== currentSessionKey() || !patch) return false;
    if (usageKey !== key) { usageKey = key; sessionInfo = null; usageFetchedAt = 0; fetchSeq += 1; }
    const prevCount = Number(sessionInfo?.key === key ? sessionInfo.session?.compactionCount : NaN);
    const compacted = hasNum(patch.compactionCount) && Number.isFinite(prevCount) && Number(patch.compactionCount) > prevCount;
    if (hasNum(patch.totalTokens) && Number(patch.totalTokens) >= 0 && liveUsage?.key === key && patch.hasActiveRun === true && patch.totalTokensFresh !== false && (Number(patch.totalTokens) > liveUsage.used || compacted)) {
      liveUsage = {key, used: Number(patch.totalTokens), at: Date.now(), baseCompactionCount: hasNum(patch.compactionCount) ? Number(patch.compactionCount) : liveUsage.baseCompactionCount};
    }
    if (bumpLive) liveSeq += 1;
    const next = syncLiveSession(key, patch, false);
    if (next) usage = next;
    reconcileCompactionState(key, sessionInfo?.session, usage);
    if (fromChanged && patch.hasActiveRun === false && liveUsage?.key === key) scheduleReconcile(key);
    else if (fromChanged && !next) fetchContextCapacity(true);
    return Boolean(next);
  };
  const applyLiveMessage = (payload, bumpLive = true) => {
    const key = typeof payload?.sessionKey === "string" ? payload.sessionKey : "", message = payload?.message;
    if (!key || key !== currentSessionKey()) return false;
    const used = message?.role === "assistant" ? promptTokensOf(message.usage) : 0, patch = extractSessionPatch(payload);
    if (used) {
      if (usageKey !== key) { usageKey = key; sessionInfo = null; usageFetchedAt = 0; fetchSeq += 1; }
      if (bumpLive) liveSeq += 1;
      liveUsage = {key, used, at: Date.now(), baseCompactionCount: baseCompactionCountOf(key, liveUsage?.key === key ? liveUsage.baseCompactionCount : null)};
      const next = syncLiveSession(key, patch, true);
      usage = next || usage;
      if (!next && bumpLive) fetchContextCapacity(true);
      return true;
    }
    if (patch && (hasNum(patch.totalTokens) || hasNum(patch.contextTokens) || patch.hasActiveRun !== undefined)) return applyLiveSnapshot(key, patch, false, bumpLive);
    if (bumpLive && message?.role === "assistant") fetchContextCapacity(true);
    return false;
  };

  const compactionStorageKey = (key) => `${COMPACTION_STATE_PREFIX}${encodeURIComponent(key)}`;
  const saveCompactionState = (key, state) => { try { localStorage.setItem(compactionStorageKey(key), JSON.stringify(state)); } catch {} };
  const readCompactionState = (key) => {
    if (!key) return null;
    try {
      const state = JSON.parse(localStorage.getItem(compactionStorageKey(key)) || "null");
      if (!state || !Number.isFinite(Number(state.startedAt))) return null;
      const done = state.phase === "complete" || state.phase === "skipped" || state.phase === "failed";
      const expired = done ? (!Number.isFinite(Number(state.completedAt)) || Date.now() - Number(state.completedAt) > COMPACTION_COMPLETE_MS) : (Date.now() - Number(state.startedAt) > COMPACTION_MAX_AGE_MS);
      if (expired) { localStorage.removeItem(compactionStorageKey(key)); return null; }
      return state;
    } catch { return null; }
  };
  const readSessionInfo = async (key, displayOnly = false) => {
    const rpc = window.__laolaoSidebar?.gwRequest;
    if (!key || typeof rpc !== "function") return null;
    const agentId = key.split(":")[1], shared = displayOnly && window.Pinkie?.sessionDisplay?.(rpc, key, "context");
    const result = await (shared || rpc("sessions.list", {agentId, limit: 1000}, 15_000));
    const session = result?.sessions?.find?.((item) => item.key === key) || null;
    return {key, session, capacity: contextCapacity(session, result?.defaults), result};
  };
  const showSnapshot = (key, info) => { if (usageKey !== key || !info?.capacity) return; sessionInfo = info; usage = info.capacity; renderContextViewer(); };
  const captureCompactionBaseline = (key, startedAt) => {
    void readSessionInfo(key).then((info) => {
      const state = readCompactionState(key);
      if (!state || state.startedAt !== startedAt || !["active", "retrying"].includes(state.phase)) return;
      if (state.beforeTokens == null && Number.isFinite(info?.capacity?.used)) state.beforeTokens = info.capacity.used;
      if (state.beforeCount == null && Number.isFinite(Number(info?.session?.compactionCount))) state.beforeCount = Number(info.session.compactionCount);
      saveCompactionState(key, state); showSnapshot(key, info);
    }).catch(() => {});
  };
  const beginCompaction = (key, source, runId = "") => {
    if (!key) return;
    const previous = readCompactionState(key), continuing = previous && ["active", "retrying"].includes(previous.phase);
    const startedAt = continuing ? previous.startedAt : Date.now(), sessionCount = sessionInfo?.key === key ? Number(sessionInfo.session?.compactionCount) : NaN;
    const state = {
      ...(continuing ? previous : {}), phase: "active", source: previous?.source || source, runId: runId || previous?.runId || "", startedAt,
      beforeTokens: previous?.beforeTokens ?? (usageKey === key ? usage?.used : null),
      beforeCount: previous?.beforeCount ?? (Number.isFinite(sessionCount) ? sessionCount : null)
    };
    saveCompactionState(key, state); renderCompactionNotice();
    if (state.beforeTokens == null || state.beforeCount == null) captureCompactionBaseline(key, startedAt);
  };
  const finishCompaction = (key, details = {}) => {
    const previous = readCompactionState(key);
    if (!previous || (["complete", "skipped", "failed"].includes(previous.phase) && details.final !== true)) return;
    const phase = details.completed ? "complete" : details.outcome === "skipped" ? "skipped" : "failed";
    const state = {
      ...previous, phase, completedAt: Date.now(), message: details.message || "",
      beforeTokens: details.tokensBefore != null && Number.isFinite(Number(details.tokensBefore)) ? Number(details.tokensBefore) : previous.beforeTokens,
      afterTokens: details.tokensAfter != null && Number.isFinite(Number(details.tokensAfter)) ? Number(details.tokensAfter) : null
    };
    saveCompactionState(key, state); renderCompactionNotice();
    if (phase !== "complete" || state.afterTokens != null) return;
    const completedAt = state.completedAt;
    void readSessionInfo(key).then((info) => {
      const current = readCompactionState(key);
      if (!current || current.phase !== "complete" || current.completedAt !== completedAt) return;
      if (Number.isFinite(Number(info?.session?.totalTokens))) current.afterTokens = Number(info.session.totalTokens);
      showSnapshot(key, info); saveCompactionState(key, current); renderCompactionNotice();
    }).catch(() => {});
  };
  const reconcileCompactionState = (key, session, capacity) => {
    const state = readCompactionState(key);
    if (!state || !["active", "retrying"].includes(state.phase)) return;
    const countAdvanced = state.beforeCount != null && Number.isFinite(Number(state.beforeCount)) && Number.isFinite(Number(session?.compactionCount)) && Number(session.compactionCount) > Number(state.beforeCount);
    const tokenCountDropped = state.beforeTokens != null && Number.isFinite(Number(state.beforeTokens)) && Number.isFinite(Number(capacity?.used)) && Number(capacity.used) < Number(state.beforeTokens);
    if (countAdvanced || tokenCountDropped) finishCompaction(key, {completed: true, tokensBefore: state.beforeTokens, tokensAfter: capacity?.used});
  };

  const fetchContextCapacity = (force = false) => {
    const key = currentSessionKey();
    if (key !== usageKey) { clearRefreshTimers(); usageKey = key; usage = sessionInfo = usageRequest = null; usageFetchedAt = 0; fetchSeq += 1; if (liveUsage?.key !== key) liveUsage = null; }
    const rpc = window.__laolaoSidebar?.gwRequest;
    const active = Boolean(document.querySelector(".chat-send-btn--stop")) || sessionInfo?.session?.hasActiveRun === true || liveUsage?.key === key;
    if (!key || typeof rpc !== "function" || (!force && (usageRequest || Date.now() - usageFetchedAt < (active ? 3000 : 15000)))) return;
    usageFetchedAt = Date.now();
    const seq = ++fetchSeq, liveAtStart = liveSeq;
    const req = readSessionInfo(key, !force).then((info) => {
      if (usageKey !== key || seq !== fetchSeq) return;
      if (liveSeq !== liveAtStart) {
        if (info?.session && (!usage || !sessionInfo?.session?.pinkieContextBreakdown)) {
          const merged = {...info.session, ...(sessionInfo?.key === key ? sessionInfo.session : {}), ...(liveUsage?.key === key ? {hasActiveRun: true} : {})};
          sessionInfo = {key, session: merged, result: info.result};
          if (!usage) usage = withLiveUsage(key, merged, info.result?.defaults);
          reconcileCompactionState(key, merged, usage);
          renderContextViewer();
        }
        return;
      }
      sessionInfo = info;
      usage = info ? withLiveUsage(key, info.session, info.result?.defaults) : null;
      reconcileCompactionState(key, info?.session, usage);
      renderContextViewer();
    }).catch(() => {}).finally(() => { if (usageRequest === req) usageRequest = null; });
    usageRequest = req;
  };

  // OpenClaw's own estimate (chars / 4), the same one its /context report uses.
  const estimateTokens = (chars) => Math.round((Number(chars) || 0) / 4);
  const shortTokens = (value) => {
    const number = Math.max(0, Number(value) || 0);
    if (number >= 1_000_000) return `${(number / 1_000_000).toFixed(number % 1_000_000 ? 2 : 0).replace(/\.?0+$/, "")}M`;
    if (number >= 1000) return `${(number / 1000).toFixed(1).replace(/\.0$/, "")}k`;
    return String(Math.round(number));
  };
  const sharePercent = (value, limit) => {
    const share = limit > 0 ? value / limit * 100 : 0;
    return share > 0 && share < 0.1 ? "<0.1%" : `${share.toFixed(1)}%`;
  };
  // Fixed parts come from the last report. The remainder is conversation.
  const contextRows = (capacity, breakdown) => {
    const reserve = capacity.compactionBudget ? Math.max(0, capacity.limit - capacity.compactionBudget.threshold) : 0;
    const fixed = breakdown ? [
      {id: "tools", label: "工具定义", tokens: estimateTokens(breakdown.tools), count: breakdown.toolCount ? `${breakdown.toolCount} 个` : ""},
      {id: "rules", label: "系统规则", tokens: estimateTokens(breakdown.rules)},
      {id: "files", label: "人格与记忆文件", tokens: estimateTokens(breakdown.files), count: breakdown.fileCount ? `${breakdown.fileCount} 个` : ""},
      {id: "skills", label: "技能目录", tokens: estimateTokens(breakdown.skills), count: breakdown.skillCount ? `${breakdown.skillCount} 个` : ""}
    ] : [];
    const fixedTotal = fixed.reduce((sum, row) => sum + row.tokens, 0);
    // A stale total can be smaller than the estimate; never show negatives.
    if (fixedTotal > capacity.used && fixedTotal > 0) fixed.forEach((row) => { row.tokens = Math.round(row.tokens * capacity.used / fixedTotal); });
    const used = breakdown
      ? [{id: "messages", label: "对话消息", tokens: Math.max(0, capacity.used - fixed.reduce((sum, row) => sum + row.tokens, 0))}, ...fixed]
      : [{id: "messages", label: "已使用", tokens: capacity.used}];
    const free = Math.max(0, capacity.limit - capacity.used - reserve);
    return [
      ...used,
      ...(reserve ? [{id: "reserve", label: "自动整理预留", tokens: Math.min(reserve, Math.max(0, capacity.limit - capacity.used))}] : []),
      {id: "free", label: "剩余空间", tokens: free}
    ];
  };

  // Metre 用自己的话描述上下文用量，不改变实际含义。
  const inMetre = () => document.documentElement.getAttribute("data-laolao-mode") === "metre";
  const METRE_ROW = {messages: "对话", tools: "工具", rules: "规则", files: "人格与记忆", skills: "技能目录", reserve: "誊清前留白", free: "空白"};
  const metreRows = (rows) => rows.map((row) => ({...row, label: row.id === "messages" && row.label === "已使用" ? "已写" : METRE_ROW[row.id] || row.label}));

  const element = (tag, className, text = "") => Object.assign(document.createElement(tag), {className, textContent: text});
  const limitRoute = (session) => {
    const providerId = session?.modelProvider, raw = session?.model;
    if (!providerId || !raw) return null;
    return {providerId, modelId: raw.startsWith(providerId + "/") ? raw.slice(providerId.length + 1) : raw};
  };
  const renderLimit = async (viewer, panel) => {
    const box = panel.querySelector(".lcv-limit"), key = currentSessionKey();
    const route = key && sessionInfo?.key === key && limitRoute(sessionInfo.session);
    const ref = JSON.stringify([key, route]);
    if (box.dataset.ref === ref) return;
    box.dataset.ref = ref;
    box.replaceChildren();
    if (!route) return;
    const current = () => viewer.open && viewer.isConnected && box.contains(status) && box.dataset.ref === ref && currentSessionKey() === key;
    const rpc = window.__laolaoSidebar?.gwRequest;
    const status = element("small", "lcv-limit-status", "正在读取模型上限…");
    status.setAttribute("role", "status");
    box.append(status);
    try {
      const info = await rpc("pinkie.modelSetup.getContextLimit", route, 10000);
      if (!current()) return;
      if (!Array.isArray(info?.options)) throw new Error();
      const head = element("div", "lcv-head"), choices = element("div", "lcv-choices");
      head.append(element("b", "", "上下文上限"), element("span", "", info.name));
      head.title = info.model;
      const label = n => n ? shortTokens(n).toUpperCase() : "自动";
      const select = n => choices.querySelectorAll("button").forEach(b => b.setAttribute("aria-pressed", String(Number(b.value) === n)));
      for (const n of [0, ...info.options]) {
        const button = element("button", "", label(n));
        button.type = "button"; button.value = String(n);
        button.title = n ? `仅将此模型限制为 ${label(n)}` : `恢复模型默认上限 ${label(info.ceiling)}`;
        button.addEventListener("click", async () => {
          if (choices.hasAttribute("aria-busy") || !current() || button.getAttribute("aria-pressed") === "true") return;
          choices.setAttribute("aria-busy", "true");
          status.textContent = "正在保存…";
          try {
            const fresh = await readSessionInfo(key);
            if (!current()) return;
            if (JSON.stringify(limitRoute(fresh?.session)) !== JSON.stringify(route)) {
              usageFetchedAt = 0; fetchContextCapacity(); throw new Error("模型已切换，请重新选择");
            }
            if (busy || fresh.session.hasActiveRun || document.querySelector(".chat-send-btn--stop")) throw new Error("请在回复结束后调整");
            const saved = await rpc("pinkie.modelSetup.setContextLimit", {...route, limit: n}, 15000);
            if (!current()) return;
            if (saved?.limit !== n || saved?.model !== info.model) throw new Error("未确认保存，请重新打开查看");
            select(n);
            status.textContent = `${n ? "已设为" : "已恢复自动 · "} ${label(saved.effective)}，仅对该模型生效。`;
            refreshUsageSoon(key);
          } catch (error) { if (current()) status.textContent = error?.message || "保存失败，请重试"; }
          finally { choices.removeAttribute("aria-busy"); }
        });
        choices.append(button);
      }
      select(info.limit);
      status.textContent = !info.options.length ? "当前模型仅支持自动上限。"
        : info.limit && !info.options.includes(info.limit) ? `上限已设为 ${label(info.limit)}，当前模型实际可用 ${label(info.effective)}。`
        : "仅此模型 · 调小后会更早整理长对话，可能节省用量，也可能丢失细节。";
      box.replaceChildren(head, choices, status);
    } catch { if (current()) status.textContent = "此模型暂时无法调整上下文上限"; }
  };
  // Dock under body to escape the composer's stacking context; preserve any focus lost in the move.
  const panelOf = (viewer) => viewer.__lcvPanel;
  const placePanel = (viewer) => {
    const panel = panelOf(viewer);
    const summary = viewer.querySelector("summary");
    if (!panel || !summary || panel.parentElement !== document.body) return;
    const rect = summary.getBoundingClientRect();
    const width = panel.offsetWidth;
    const left = `${Math.round(Math.max(12, Math.min(rect.right - width, innerWidth - width - 12)))}px`;
    const bottom = `${Math.round(Math.max(12, innerHeight - rect.top + 10))}px`;
    if (panel.style.left !== left) panel.style.left = left;
    const maxHeight = `${Math.max(100, rect.top - 22)}px`;
    if (panel.style.maxHeight !== maxHeight) panel.style.maxHeight = maxHeight;
    if (panel.style.bottom !== bottom) panel.style.bottom = bottom;
  };
  const dockPanel = (viewer) => {
    const panel = panelOf(viewer); if (!panel) return;
    if (viewer.open && viewer.isConnected) {
      if (panel.parentElement !== document.body) {
        const focused = document.activeElement;
        document.body.append(panel); panel.classList.add("is-floating");
        if (document.activeElement === document.body && panel.contains(focused)) focused.focus({preventScroll: true});
      }
      placePanel(viewer);
    } else if (panel.parentElement !== viewer) {
      panel.classList.remove("is-floating");
      if (viewer.isConnected) viewer.append(panel); else panel.remove();
    }
  };
  const buildContextViewer = () => {
    const viewer = document.createElement("details");
    viewer.className = "laolao-context-viewer";
    viewer.innerHTML = `<summary><svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><circle cx="8" cy="8" r="6.5" class="laolao-context-viewer__track"/><circle cx="8" cy="8" r="6.5" class="laolao-context-viewer__fill"/></svg><span class="laolao-context-viewer__percent"></span></summary>`
      + `<section class="laolao-context-viewer__popover" role="dialog" aria-label="上下文">`
      + `<header class="lcv-head"><strong>上下文</strong><small class="lcv-muted lcv-source"></small></header>`
      + `<div class="lcv-total"><b class="lcv-used"></b><small class="lcv-muted lcv-amount"></small></div>`
      + `<div class="lcv-bar" aria-hidden="true"></div>`
      + `<ul class="lcv-rows"></ul>`
      + `<small class="lcv-muted lcv-note"></small>`
      + `<div class="lcv-limit" role="group" aria-label="当前模型的上下文上限"></div>`
      + `<footer class="lcv-actions"><button type="button" class="laolao-context-viewer__compact">现在整理上下文</button></footer>`
      + `</section>`;
    const panel = viewer.querySelector(".laolao-context-viewer__popover");
    viewer.__lcvPanel = panel;
    panel.querySelector(".laolao-context-viewer__compact").addEventListener("click", (event) => {
      event.preventDefault();
      viewer.removeAttribute("open");
      void compact(document.querySelector(`.${BUTTON_CLASS}`) || makeButton());
    });
    viewer.addEventListener("toggle", () => {
      dockPanel(viewer);
      if (!viewer.open) delete panel.querySelector(".lcv-limit").dataset.ref;
      else {
        usageFetchedAt = 0;
        fetchContextCapacity();
        renderContextViewer();
      }
    });
    return viewer;
  };

  const renderContextViewer = () => {
    const metas = document.querySelectorAll(".agent-chat__composer-meta");
    document.querySelectorAll(".laolao-context-viewer").forEach((node) => {
      if (!node.closest(".agent-chat__composer-meta") || metas.length !== 1) { node.remove(); panelOf(node)?.remove(); }
    });
    document.querySelectorAll(".laolao-context-viewer__popover.is-floating").forEach((panel) => {
      const owner = Array.from(document.querySelectorAll(".laolao-context-viewer")).find((node) => panelOf(node) === panel);
      if (!owner?.open) panel.remove();
    });
    if (metas.length !== 1 || !usageKey) return;
    const meta = metas[0];
    const ratio = usageKey === currentSessionKey() ? usage : null;
    const breakdown = ratio && sessionInfo?.key === usageKey ? sessionInfo.session?.pinkieContextBreakdown || null : null;
    const metre = inMetre();
    const describeThreshold = (capacity) => {
      const budget = capacity?.compactionBudget;
      if (!budget) return "";
      return metre
        ? `写到 ${Math.round(budget.triggerRatio * 100)}%（约 ${formatTokens(budget.threshold)} 令牌）会自动誊清`
        : `到约 ${formatTokens(budget.threshold)} 令牌（${Math.round(budget.triggerRatio * 100)}%）时自动整理`;
    };
    let viewer = meta.querySelector(".laolao-context-viewer");
    if (!viewer) {
      viewer = buildContextViewer();
      meta.append(viewer);
    }
    const label = ratio ? `${ratio.approximate ? "约 " : ""}${ratio.percent}%` : "—";
    const panel = panelOf(viewer);
    const setText = (selector, value) => {
      const node = viewer.querySelector(selector) || panel?.querySelector(selector);
      if (node && node.textContent !== value) node.textContent = value;
    };
    setText(".laolao-context-viewer__percent", label);
    const offset = String(40.84 * (1 - (ratio?.percent || 0) / 100));
    const fill = viewer.querySelector(".laolao-context-viewer__fill");
    if (fill.style.strokeDashoffset !== offset) fill.style.strokeDashoffset = offset;
    const thresholdText = describeThreshold(ratio), summary = viewer.querySelector("summary");
    const exactTitle = ratio ? `${shortTokens(ratio.used)} / ${shortTokens(ratio.limit)}（${sharePercent(ratio.used, ratio.limit)}）` : "等待用量数据";
    if (summary.title !== exactTitle) summary.title = exactTitle;
    const aria = ratio ? `上下文容量：已用${label}，${formatTokens(ratio.used)} / ${formatTokens(ratio.limit)} 令牌${thresholdText ? `；${thresholdText}` : ""}` : "上下文容量：等待用量数据";
    if (summary.getAttribute("aria-label") !== aria) summary.setAttribute("aria-label", aria);
    const usageSig = ratio ? `${usageKey}:${ratio.used}/${ratio.limit}` : "", prevSig = viewer.dataset.usage || "";
    if (prevSig !== usageSig) {
      viewer.dataset.usage = usageSig;
      if (prevSig && usageSig && prevSig.startsWith(`${usageKey}:`)) {
        viewer.classList.remove("is-live-tick"); void viewer.offsetWidth; viewer.classList.add("is-live-tick");
        clearTimeout(liveTickTimer); liveTickTimer = setTimeout(() => viewer.classList.remove("is-live-tick"), 700);
      }
    }
    const level = !ratio ? "" : ratio.compactionBudget && ratio.used >= ratio.compactionBudget.threshold * 0.9 ? "high" : ratio.percent >= 50 ? "mid" : "low";
    if (viewer.dataset.level !== level) viewer.dataset.level = level;
    dockPanel(viewer);
    if (!viewer.open) return;
    void renderLimit(viewer, panel);
    setText(".lcv-head strong", metre ? "谱纸" : "上下文");
    setText(".lcv-used", ratio ? `${metre ? "已写" : "已使用"} ${label}` : metre ? "还没拿到用量" : "等待会话用量数据");
    setText(".lcv-amount", ratio ? `${shortTokens(ratio.used)} / ${shortTokens(ratio.limit)}` : "");
    setText(".lcv-source", ratio ? (breakdown ? (metre ? "细目是估的" : "明细为估算") : "") : "");
    const rows = ratio ? (metre ? metreRows : (list) => list)(contextRows(ratio, breakdown)) : [];
    const signature = JSON.stringify([metre, rows.map((row) => [row.id, row.tokens, row.count || ""])]);
    if (viewer.dataset.rows !== signature) {
      viewer.dataset.rows = signature;
      const bar = panel.querySelector(".lcv-bar");
      const list = panel.querySelector(".lcv-rows");
      bar.replaceChildren(...rows.filter((row) => row.id !== "free" && row.tokens > 0).map((row) => {
        const part = element("i", `lcv-c-${row.id}`);
        part.style.width = `${Math.max(0.6, row.tokens / ratio.limit * 100)}%`;
        return part;
      }));
      list.replaceChildren(...rows.map((row) => {
        const item = element("li", `lcv-row lcv-c-${row.id}`);
        const name = element("span", "lcv-name", row.label);
        if (row.count) name.append(" ", element("small", "lcv-muted", row.count));
        item.append(document.createElement("i"), name, element("b", "", shortTokens(row.tokens)),
          element("small", "lcv-muted", sharePercent(row.tokens, ratio.limit)));
        return item;
      }));
    }
    const notes = [];
    if (ratio?.approximate) notes.push(metre ? "用量是估的" : "用量为估算");
    if (thresholdText) notes.push(thresholdText);
    if (metre && ratio) notes.push("誊清：把前面的对话浓缩成一页摘要，接着写");
    if (ratio && !breakdown) notes.push(metre ? "发一条消息后分得出每一类" : "发一条消息后会显示每一类占多少");
    setText(".lcv-note", ratio ? notes.join(metre ? "\n" : " · ") : metre ? "拿到用量后会自己更新" : "有用量数据后会自动更新");
    const main = panel.querySelector(".laolao-context-viewer__compact");
    const state = readCompactionState(usageKey);
    const compacting = busy || ["active", "retrying"].includes(state?.phase);
    const streaming = Boolean(document.querySelector(".chat-send-btn--stop"));
    const mainText = metre
      ? (compacting ? "正在誊清…" : streaming ? "这一段奏完再誊清" : "现在誊清")
      : compacting ? "正在整理上下文…" : streaming ? "回复结束后可以整理" : "现在整理上下文";
    if (main.textContent !== mainText) main.textContent = mainText;
    const disabled = compacting || streaming || !ratio;
    if (main.disabled !== disabled) main.disabled = disabled;
    placePanel(viewer);
  };

  const renderCompactionNotice = () => {
    const key = currentSessionKey();
    const state = readCompactionState(key);
    document.querySelectorAll(".laolao-compaction-notice").forEach((node) => {
      if (!state || node.closest("[data-pinkie-compaction]")?.dataset.pinkieCompaction !== key) { window.Pinkie?.compactionGlyph?.park(node.querySelector(".laolao-compaction-notice__icon")); noticeMotionObserver?.unobserve(node); node.remove(); }
    });
    if (!state) return;
    // Use only the native per-session slot, never Lit's message list or the composer.
    const host = Array.from(document.querySelectorAll("[data-pinkie-compaction]"))
      .find((node) => node.dataset.pinkieCompaction === key);
    if (!host) return;
    let notice = host.querySelector(".laolao-compaction-notice");
    if (!notice) {
      notice = element("div", "laolao-compaction-notice");
      notice.setAttribute("role", "status");
      notice.setAttribute("aria-live", "polite");
      notice.dataset.laolaoCompactionNotice = "true";
      const icon = element("span", "laolao-compaction-notice__icon", "C.le.");
      icon.setAttribute("aria-hidden", "true");
      const copy = element("strong", "laolao-compaction-notice__copy");
      const note = element("span", "laolao-compaction-notice__note");
      const elapsed = element("span", "laolao-compaction-notice__elapsed");
      elapsed.setAttribute("aria-hidden", "true");
      notice.append(icon, copy, note, elapsed);
      notice.dataset.motion = document.hidden ? "paused" : "running";
      noticeMotionObserver?.observe(notice);
    }
    if (notice.parentElement !== host) host.prepend(notice);
    const active = state.phase === "active" || state.phase === "retrying";
    const phaseChanged = notice.dataset.phase !== state.phase;
    notice.dataset.phase = state.phase;
    // Control UI installs one renderer per document. Until it boots, keep the text fallback.
    window.Pinkie?.compactionGlyph?.mount(notice.querySelector(".laolao-compaction-notice__icon"), state.phase);
    const copy = notice.querySelector(".laolao-compaction-notice__copy");
    const note = notice.querySelector(".laolao-compaction-notice__note");
    const elapsed = notice.querySelector(".laolao-compaction-notice__elapsed");
    let message = "";
    let description = "";
    if (state.phase === "active") {
      message = "正在整理上下文";
      description = "最近内容会保留，历史记录仍可回看。";
    } else if (state.phase === "retrying") {
      message = document.documentElement.getAttribute("data-laolao-mode") === "metre" ? "整理好了，接着处理" : "整理好了，接着处理～";
      description = document.documentElement.getAttribute("data-laolao-mode") === "metre" ? "正在恢复当前任务，工作进度会继续显示。" : "碧琪正在恢复当前任务，工作进度会继续显示。";
    }
    else if (state.phase === "complete") {
      const before = formatTokens(state.beforeTokens);
      const after = formatTokens(state.afterTokens);
      message = "对话整理好啦";
      description = before && after
        ? `整理前 ${before} → 整理后 ${after} 令牌`
        : "最近的内容已保留，可以继续当前任务。";
    } else if (state.phase === "skipped") message = "当前内容暂时不需要整理";
    else { message = "这次整理没有完成"; description = "当前对话仍保留，可以稍后再试。"; }
    if (copy.textContent !== message) copy.textContent = message;
    if (note.textContent !== description) note.textContent = description;
    if (note.title !== description) note.title = description;
    const seconds = Math.max(0, Math.floor((Date.now() - Number(state.startedAt)) / 1000));
    const timeText = active
      ? `已用时 ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`
      : "";
    if (elapsed.textContent !== timeText) elapsed.textContent = timeText;
    if (phaseChanged) host.closest("openclaw-chat-pane")?.requestUpdate?.();
  };

  // Usage persists on completion: refresh now and reconcile until persisted totalTokens catches up.
  let usageRefreshTimers = [];
  const clearRefreshTimers = () => { while (usageRefreshTimers.length) clearTimeout(usageRefreshTimers.pop()); };
  const scheduleReconcile = (key) => {
    clearRefreshTimers();
    for (const ms of [600, 2000, 4500]) usageRefreshTimers.push(setTimeout(() => { if (key === currentSessionKey() && (ms <= 600 || liveUsage?.key === key)) fetchContextCapacity(true); }, ms));
  };
  const markChangedHandled = () => { skipNextChanged = true; Promise.resolve().then(() => { skipNextChanged = false; }); };
  const refreshUsageSoon = (key) => { if (key !== currentSessionKey()) return; fetchContextCapacity(true); scheduleReconcile(key); };

  const handleCompactionEvent = (event) => {
    const name = event.detail?.event, payload = event.detail?.payload || {};
    const key = typeof payload.sessionKey === "string" ? payload.sessionKey : "";
    if (!key || !SESSION_KEY_RE.test(key)) return;
    if (name === "session.message") { if (applyLiveMessage(payload)) renderContextViewer(); return; }
    if (name === "sessions.changed") {
      markChangedHandled();
      if (key === currentSessionKey()) {
        const patch = extractSessionPatch(payload);
        if (patch && applyLiveSnapshot(key, patch, true)) renderContextViewer();
        else fetchContextCapacity(true);
      }
      return;
    }
    const terminal = name === "agent" && payload.stream === "lifecycle" && ["end", "error"].includes(payload.data?.phase)
      || name === "chat" && ["final", "aborted", "error"].includes(payload.state);
    if (terminal) {
      refreshUsageSoon(key);
      if (name === "chat") markChangedHandled();
      if (key === currentSessionKey() && applyLiveMessage(payload, false)) renderContextViewer();
      const state = readCompactionState(key);
      if (state?.phase === "retrying" && state.runId && state.runId === payload.runId) finishCompaction(key, {completed: true});
      return;
    }
    if (name === "session.operation" && payload.operation === "compact") {
      if (payload.phase === "start") beginCompaction(key, "manual", payload.operationId || "");
      else if (payload.phase === "end") {
        refreshUsageSoon(key);
        finishCompaction(key, {completed: payload.completed === true, outcome: payload.completed === false ? "failed" : "", tokensBefore: payload.tokensBefore, tokensAfter: payload.tokensAfter});
      }
      return;
    }
    if (name !== "agent" || payload.stream !== "compaction") return;
    const details = payload.data || {};
    if (details.phase === "start") beginCompaction(key, "automatic", payload.runId || "");
    else if (details.phase === "end" && details.willRetry === true && details.completed === true) {
      const state = readCompactionState(key);
      if (state) { state.phase = "retrying"; state.runId = payload.runId || state.runId; saveCompactionState(key, state); renderCompactionNotice(); }
    } else if (details.phase === "end" && details.preflight === true && details.skipped === true) {
      // The pre-send check skipped compaction; clear its pending notice silently.
      const state = readCompactionState(key);
      if (state && ["active", "retrying"].includes(state.phase)) { try { localStorage.removeItem(compactionStorageKey(key)); } catch {} renderCompactionNotice(); }
    } else if (details.phase === "end") {
      refreshUsageSoon(key);
      finishCompaction(key, {completed: details.completed === true, outcome: details.completed === false ? "failed" : "", tokensBefore: details.tokensBefore, tokensAfter: details.tokensAfter});
    }
  };

  const localizeCompactionDividers = () => {
    const labelText = "前面的对话已整理，原始记录仍保留";
    document.querySelectorAll(".chat-divider").forEach((divider) => {
      const label = divider.querySelector(".chat-divider__label");
      if (!label) return;
      // Keep Lit's nodes and bindings intact.
      for (const node of label.childNodes) {
        if (node.nodeType === 3 && node.nodeValue?.trim() && node.nodeValue !== labelText) node.nodeValue = labelText;
      }
      const rule = divider.querySelector(".chat-divider__rule");
      if (rule?.getAttribute("aria-label") !== labelText) rule?.setAttribute("aria-label", labelText);
    });
  };

  const compact = async (button) => {
    if (busy) return;
    if (document.querySelector(".chat-send-btn--stop")) return toast("当前回复完成后再整理上下文");
    const key = currentSessionKey();
    const rpc = window.__laolaoSidebar?.gwRequest;
    if (!key || key.includes(":subagent:") || typeof rpc !== "function") return toast("当前会话还没连接好");
    busy = true;
    closePopover();
    button.classList.add("is-running");
    button.disabled = true;
    button.setAttribute("aria-label", "正在整理上下文");
    beginCompaction(key, "manual");
    try {
      const agentId = key.split(":")[1] || undefined;
      const result = await rpc("sessions.compact", {key, agentId}, 600_000);
      if (!result?.ok) throw new Error("整理没有完成");
      finishCompaction(key, {
        completed: result.compacted === true,
        outcome: result.compacted === false ? "skipped" : "",
        final: true,
        tokensBefore: result.result?.tokensBefore,
        tokensAfter: result.result?.tokensAfter
      });
      window.dispatchEvent(new Event("laolao:sessions-changed"));
    } catch {
      finishCompaction(key, {outcome: "failed", final: true});
    } finally {
      busy = false;
      button.classList.remove("is-running");
      button.disabled = false;
      button.setAttribute("aria-label", "手动整理上下文");
    }
  };

  const openPopover = (button) => {
    if (popover) { closePopover(); return; }
    popover = document.createElement("section");
    popover.id = POPOVER_ID;
    popover.setAttribute("role", "dialog");
    popover.setAttribute("aria-label", "手动整理上下文");
    const copy = element("div", "laolao-context-compact__copy");
    copy.append(element("strong", "", "整理上下文"), element("span", "", "浓缩较早内容，最近对话和工作检查点继续保留。"));
    const actions = element("div", "laolao-context-compact__actions");
    const cancel = element("button", "", "取消"), confirm = element("button", "is-primary", "开始整理");
    cancel.type = confirm.type = "button";
    cancel.addEventListener("click", closePopover);
    confirm.addEventListener("click", () => void compact(button));
    actions.append(cancel, confirm);
    popover.append(copy, actions);
    document.body.append(popover);
    const buttonRect = button.getBoundingClientRect();
    const rect = popover.getBoundingClientRect();
    popover.style.left = `${Math.max(10, Math.min(buttonRect.right - rect.width, innerWidth - rect.width - 10))}px`;
    popover.style.top = `${Math.max(10, buttonRect.top - rect.height - 8)}px`;
    button.setAttribute("aria-expanded", "true");
  };

  const makeButton = () => {
    const button = element("button", BUTTON_CLASS);
    button.type = "button";
    button.setAttribute("aria-label", "手动整理上下文"); button.setAttribute("aria-expanded", "false"); button.title = "手动整理上下文";
    button.innerHTML = "<svg viewBox='0 0 24 24' aria-hidden='true'><path d='M5 8h5V3M19 16h-5v5M10 8 4 2M14 16l6 6'/><path d='M14 8h5V3M10 16H5v5'/></svg>";
    button.addEventListener("click", () => openPopover(button));
    return button;
  };
  const render = () => {
    document.querySelectorAll(`.${BUTTON_CLASS}`).forEach((node) => { if (!node.closest(".agent-chat__composer-actions")) node.remove(); });
    const actions = document.querySelector(".agent-chat__composer-actions");
    if (actions && !actions.querySelector(`.${BUTTON_CLASS}`)) {
      const deepThink = actions.querySelector(".laolao-deep-think-btn"), button = makeButton();
      if (deepThink) actions.insertBefore(button, deepThink); else actions.append(button);
    }
    fetchContextCapacity(); renderContextViewer(); renderCompactionNotice(); localizeCompactionDividers();
  };

  const ensureStyle = () => {
    if (document.getElementById("laolao-context-compact-style")) return;
    const style = document.createElement("style");
    style.id = "laolao-context-compact-style";
    style.textContent = `
.laolao-context-compact-btn{position:relative;display:inline-grid;place-items:center;width:30px;height:30px;margin:0 2px;padding:0;border:1px solid transparent;border-radius:999px;background:transparent;color:#a34b72;cursor:pointer;transition:background .16s ease,border-color .16s ease,color .16s ease}.laolao-context-compact-btn:hover,.laolao-context-compact-btn[aria-expanded="true"]{border-color:rgba(205,91,141,.28);background:rgba(255,248,252,.48)}.laolao-context-compact-btn svg{width:16px;height:16px;fill:none;stroke:currentColor;stroke-width:1.45;stroke-linecap:round;stroke-linejoin:round}.laolao-context-compact-btn.is-running svg{animation:laolao-context-spin 1.1s linear infinite}.laolao-context-compact-btn:disabled{cursor:wait;opacity:.72}
#laolao-context-compact-popover{position:fixed;z-index:2147483000;width:min(286px,calc(100vw - 20px));padding:12px;border:1px solid rgba(255,255,255,.74);border-radius:17px;background:linear-gradient(145deg,rgba(255,252,253,.94),rgba(249,228,240,.91));color:#61394e;box-shadow:0 18px 42px rgba(84,42,65,.16),inset 0 1px rgba(255,255,255,.78);animation:laolao-context-pop .16s cubic-bezier(.2,.78,.28,1) both}.laolao-context-compact__copy{display:flex;flex-direction:column;gap:4px}.laolao-context-compact__copy strong{font-size:12px}.laolao-context-compact__copy span{color:rgba(97,57,78,.62);font-size:10.5px;line-height:1.45}.laolao-context-compact__actions{display:flex;justify-content:flex-end;gap:6px;margin-top:10px}.laolao-context-compact__actions button{padding:5px 10px;border:1px solid rgba(184,99,136,.18);border-radius:999px;background:rgba(255,255,255,.42);color:inherit;font-size:10.5px;cursor:pointer}.laolao-context-compact__actions button.is-primary{border-color:rgba(205,76,132,.26);background:#d85b91;color:white}
#laolao-context-compact-toast{position:fixed;left:50%;bottom:72px;z-index:2147483647;max-width:min(520px,84vw);padding:8px 14px;border:1px solid rgba(255,255,255,.74);border-radius:999px;background:rgba(252,235,244,.96);color:#6d3650;box-shadow:0 10px 28px rgba(106,48,79,.16);font-size:12px;opacity:0;pointer-events:none;transform:translate(-50%,6px);transition:opacity .18s ease,transform .18s ease;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}#laolao-context-compact-toast.is-visible{opacity:1;transform:translate(-50%,0)}
@keyframes laolao-context-spin{to{transform:rotate(360deg)}}@keyframes laolao-context-pop{from{opacity:0;transform:translateY(4px) scale(.985)}to{opacity:1;transform:none}}@media(prefers-reduced-motion:reduce){.laolao-context-compact-btn,.laolao-context-compact-btn svg,#laolao-context-compact-popover,#laolao-context-compact-toast{animation:none!important;transition:none!important}}
.laolao-context-viewer{position:relative;color:#776b88;flex:none}.laolao-context-viewer summary{display:inline-flex;align-items:center;gap:5px;min-height:24px;padding:0 6px;border-radius:999px;cursor:pointer;list-style:none;font-size:11px;font-variant-numeric:tabular-nums}.laolao-context-viewer summary::-webkit-details-marker{display:none}.laolao-context-viewer summary:hover,.laolao-context-viewer[open] summary{background:rgba(206,140,181,.13)}.laolao-context-viewer.is-live-tick summary{animation:lcv-tick .65s ease}@keyframes lcv-tick{0%{background:rgba(206,140,181,.26)}100%{background:transparent}}.laolao-context-viewer svg{transform:rotate(-90deg);flex:none}.laolao-context-viewer circle{fill:none;stroke-width:2.5}.laolao-context-viewer__track{stroke:rgba(119,107,136,.22)}.laolao-context-viewer__fill{stroke:#bd73a2;stroke-linecap:round;stroke-dasharray:40.84;transition:stroke-dashoffset .35s ease}.laolao-context-viewer[data-level="mid"] .laolao-context-viewer__fill{stroke:#c9789f}.laolao-context-viewer[data-level="high"] .laolao-context-viewer__fill{stroke:#e0607e}html:not([data-pinkie-night]):not([data-theme="dark"]):not([data-laolao-mode="metre"]) .laolao-context-viewer:not([open]) > summary:not(:hover) > .laolao-context-viewer__percent{color:color-mix(in srgb,var(--muted) 30%,var(--text-strong))}
.laolao-context-viewer__popover{position:absolute;right:0;bottom:calc(100% + 10px);z-index:100;width:min(312px,calc(100vw - 24px));box-sizing:border-box;padding:16px 16px 14px;border:1px solid rgba(255,255,255,.8);border-radius:18px;background:linear-gradient(150deg,rgba(255,252,254,.97),rgba(249,236,245,.95));box-shadow:0 18px 44px rgba(88,54,77,.17),inset 0 1px rgba(255,255,255,.8);backdrop-filter:blur(18px) saturate(120%);-webkit-backdrop-filter:blur(18px) saturate(120%);color:#4d3a52;font-size:12px;line-height:1.35;--lcv-messages:#d46a9d;--lcv-tools:#8e9be3;--lcv-rules:#e2a45f;--lcv-files:#5fb3a2;--lcv-skills:#b48ad8;--lcv-reserve:rgba(119,107,136,.32);--lcv-free:rgba(119,107,136,.12);--lcv-muted:#8a7c90}
.laolao-context-viewer__popover.is-floating{position:fixed;right:auto;bottom:auto;z-index:2147482000;animation:lcv-pop .18s cubic-bezier(.2,.78,.28,1) both}@keyframes lcv-pop{from{opacity:0;translate:0 6px;scale:.98}to{opacity:1;translate:0 0;scale:1}}
.laolao-context-viewer__popover .lcv-muted{color:var(--lcv-muted);font-weight:400}
.lcv-head{display:flex;align-items:baseline;justify-content:space-between;gap:8px}.lcv-head strong{font-size:13px;font-weight:650;letter-spacing:.02em}.lcv-source{font-size:10.5px}
.lcv-total{display:flex;align-items:baseline;justify-content:space-between;gap:10px;margin-top:10px;font-variant-numeric:tabular-nums}.lcv-used{font-size:17px;font-weight:650}.lcv-amount{font-size:12px}
.lcv-bar{display:flex;gap:2px;height:7px;margin:10px 0 12px;border-radius:99px;background:var(--lcv-free);overflow:hidden}.lcv-bar i{display:block;height:100%;flex:none;border-radius:2px;transition:width .35s ease}
.lcv-rows{display:grid;gap:7px;margin:0;padding:0;list-style:none}.lcv-row{display:grid;grid-template-columns:10px minmax(0,1fr) auto 46px;align-items:center;gap:9px;font-variant-numeric:tabular-nums}.lcv-row>i{width:10px;height:10px;border-radius:3px}.lcv-name{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.lcv-name small{font-size:10.5px}.lcv-row b{font-weight:550;text-align:right}.lcv-row>small{text-align:right;font-size:11px}
.lcv-c-messages{background:var(--lcv-messages)}.lcv-c-tools{background:var(--lcv-tools)}.lcv-c-rules{background:var(--lcv-rules)}.lcv-c-files{background:var(--lcv-files)}.lcv-c-skills{background:var(--lcv-skills)}.lcv-c-reserve{background:repeating-linear-gradient(135deg,var(--lcv-reserve) 0 3px,transparent 3px 6px)}.lcv-c-free{background:var(--lcv-free)}
.lcv-row.lcv-c-messages,.lcv-row.lcv-c-tools,.lcv-row.lcv-c-rules,.lcv-row.lcv-c-files,.lcv-row.lcv-c-skills,.lcv-row.lcv-c-reserve,.lcv-row.lcv-c-free{background:none}
.lcv-row.lcv-c-messages>i{background:var(--lcv-messages)}.lcv-row.lcv-c-tools>i{background:var(--lcv-tools)}.lcv-row.lcv-c-rules>i{background:var(--lcv-rules)}.lcv-row.lcv-c-files>i{background:var(--lcv-files)}.lcv-row.lcv-c-skills>i{background:var(--lcv-skills)}.lcv-row.lcv-c-reserve>i{background:repeating-linear-gradient(135deg,var(--lcv-reserve) 0 2px,transparent 2px 4px);box-shadow:inset 0 0 0 1px var(--lcv-reserve)}.lcv-row.lcv-c-free>i{background:transparent;box-shadow:inset 0 0 0 1px var(--lcv-reserve)}
.lcv-row.lcv-c-free,.lcv-row.lcv-c-reserve{color:var(--lcv-muted)}
.lcv-note{display:block;margin-top:12px;padding-top:10px;border-top:1px solid rgba(119,107,136,.14);font-size:11px;line-height:1.5}.lcv-note:empty{display:none}
.laolao-context-viewer__popover.is-floating{overflow-y:auto;overscroll-behavior:contain}.lcv-limit:not(:empty){margin-top:12px;padding-top:11px;border-top:1px solid color-mix(in srgb,currentColor 12%,transparent)}
.lcv-limit .lcv-head b{flex:none;font-size:12px}.lcv-limit .lcv-head span{font-size:11px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;opacity:.8}.lcv-limit-status{display:block;font-size:11px;line-height:1.5;opacity:.85}
.lcv-choices{display:flex;gap:4px;margin:9px 0 7px}.lcv-choices button{font:inherit;font-weight:550;cursor:pointer;flex:1;min-width:0;height:31px;padding:0;border-radius:9px;border:1px solid color-mix(in srgb,currentColor 14%,transparent);background:color-mix(in srgb,currentColor 4%,transparent);color:inherit}
.lcv-choices button:hover{border-color:var(--lcv-messages)}.lcv-choices button[aria-pressed="true"]{color:white;background:var(--metre-cobalt,#a63a6d);border-color:transparent}.lcv-choices[aria-busy]{opacity:.6}
.lcv-actions{margin-top:10px}.laolao-context-viewer__compact{display:block;width:100%;height:32px;border:1px solid rgba(184,99,136,.24);border-radius:10px;background:rgba(255,255,255,.78);color:inherit;font:500 12px/1 inherit;cursor:pointer;transition:background .16s ease,border-color .16s ease}.laolao-context-viewer__compact:hover:not(:disabled){background:#fff;border-color:rgba(205,91,141,.38)}.laolao-context-viewer__compact:disabled{cursor:default;opacity:.6}
.laolao-context-viewer__popover :is(button):focus-visible{outline:2px solid rgba(207,66,130,.45);outline-offset:1px}
html[data-pinkie-night]:not(#_n) .laolao-context-viewer__popover{--lcv-muted:#a99bb0;--lcv-reserve:rgba(220,205,230,.3);--lcv-free:rgba(255,255,255,.08)}
html[data-pinkie-night]:not(#_n) .laolao-context-viewer__popover .lcv-muted,html[data-pinkie-night]:not(#_n) .laolao-context-viewer__popover .lcv-row.lcv-c-free span,html[data-pinkie-night]:not(#_n) .laolao-context-viewer__popover .lcv-row.lcv-c-reserve span{color:var(--lcv-muted)!important}
html[data-pinkie-night]:not(#_n) .lcv-note{border-top-color:rgba(255,255,255,.08)}
@media(prefers-reduced-motion:reduce){.lcv-bar i,.laolao-context-viewer__compact{transition:none}.laolao-context-viewer__popover.is-floating,.laolao-context-viewer.is-live-tick summary{animation:none}}
.agent-chat__composer-meta:has(> .laolao-context-viewer) > .context-usage{display:none!important}
.compaction-indicator--active:not(.laolao-compaction-notice),.compaction-indicator--complete:not(.laolao-compaction-notice){display:none!important}.agent-chat__composer-status-stack:not(:has(.fallback-indicator,.agent-chat__goal,.compaction-indicator--fallback,.compaction-indicator--fallback-cleared)){display:none}
.pinkie-chat-compaction:empty{display:none}
/* Context compaction: a borderless divider in the timeline. The knot canvas
   spans the row; status and timer sit centred beneath it. */
.laolao-compaction-notice{--memory-ink:#2c2945;--memory-muted:#7a7590;--memory-glint:#2f7bff;display:grid;grid-template-columns:minmax(0,1fr) auto auto minmax(0,1fr);grid-template-areas:"art art art art" ". copy time ." "note note note note";column-gap:8px;align-items:center;box-sizing:border-box;width:min(640px,calc(100% - 32px));max-width:100%;margin:12px auto 14px;padding:0;border:0;background:none;box-shadow:none;color:var(--memory-ink);overflow:hidden}
.laolao-compaction-notice__icon{grid-area:art;display:block;position:relative;width:100%;height:34px;color:var(--memory-ink)}
.pinkie-compaction-knot,.pinkie-compaction-knot>canvas{display:block;width:100%;height:34px}
.laolao-compaction-notice__icon::before{content:none}
.laolao-compaction-notice__copy{grid-area:copy;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12px;font-weight:600;line-height:20px;letter-spacing:.02em}
.laolao-compaction-notice:is([data-phase="active"],[data-phase="retrying"]) .laolao-compaction-notice__copy{background-image:linear-gradient(105deg,var(--memory-ink) 0 40%,var(--memory-glint) 50%,var(--memory-ink) 60% 100%);background-size:250% 100%;-webkit-background-clip:text;background-clip:text;-webkit-text-fill-color:transparent;animation:pinkie-memory-sheen 2.8s linear infinite}
.laolao-compaction-notice__elapsed{grid-area:time;font-size:11px;line-height:20px;color:var(--memory-muted);font-variant-numeric:tabular-nums;white-space:nowrap}
.laolao-compaction-notice__elapsed:not(:empty)::before{content:"·";margin-right:8px;opacity:.6}
.laolao-compaction-notice__elapsed:empty{display:none}
.laolao-compaction-notice:has(.laolao-compaction-notice__elapsed:empty) .laolao-compaction-notice__copy{grid-column:2 / 4;text-align:center}
.laolao-compaction-notice__note{grid-area:note;min-width:0;font-size:11px;line-height:17px;color:var(--memory-muted);text-align:center;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.laolao-compaction-notice__note:empty{display:none}
.laolao-compaction-notice[data-phase="failed"]{--memory-ink:#8a5d2c;--memory-muted:#9a7a5a}
html:is([data-pinkie-night],[data-theme-mode="dark"]) .laolao-compaction-notice{--memory-ink:#e9eeff;--memory-muted:#9aa2c0;--memory-glint:#8ccaff}
html:is([data-pinkie-night],[data-theme-mode="dark"]) .laolao-compaction-notice[data-phase="failed"]{--memory-ink:#e8c08f;--memory-muted:#b89d7e}
.laolao-compaction-notice[data-motion="paused"] *{animation-play-state:paused!important}
@keyframes pinkie-memory-sheen{from{background-position:130% 0}to{background-position:-130% 0}}
@media(max-width:640px){.laolao-compaction-notice{width:calc(100% - 24px);margin:10px 12px 12px}}
@media(prefers-reduced-motion:reduce){.laolao-compaction-notice *{animation:none!important}.laolao-compaction-notice .laolao-compaction-notice__copy{-webkit-text-fill-color:currentColor;background:none}}
.chat-divider{margin:6px 8px!important}.chat-divider__rule{gap:8px!important;min-height:15px}.chat-divider__label{color:#a34b72!important;font-size:10.5px!important;letter-spacing:.025em;line-height:1.35;white-space:nowrap}.chat-divider__line{opacity:.45}.chat-divider__details{display:none!important}
`;
    document.head.append(style);
  };

  document.addEventListener("pointerdown", (event) => {
    if (popover && !popover.contains(event.target) && !event.target.closest?.(`.${BUTTON_CLASS}`)) closePopover();
    document.querySelectorAll(".laolao-context-viewer[open]").forEach((viewer) => {
      if (!viewer.contains(event.target) && !panelOf(viewer)?.contains(event.target)) viewer.removeAttribute("open");
    });
  }, true);
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
    closePopover();
    const open = document.querySelector(".laolao-context-viewer[open]"), owned = open && (open.contains(event.target) || panelOf(open)?.contains(event.target));
    if (open) { open.removeAttribute("open"); if (owned) { event.preventDefault(); open.querySelector("summary")?.focus({preventScroll: true}); } }
  });
  // Keep the floating panel beside its ring when the window changes size.
  window.addEventListener("resize", () => document.querySelectorAll(".laolao-context-viewer[open]").forEach(placePanel), {passive: true});
  ensureStyle();
  render();
  window.Pinkie?.domWatch?.poll(render, 900);
  window.addEventListener("pinkie:gateway-event", handleCompactionEvent);
  window.addEventListener("laolao:sessions-changed", () => { if (!skipNextChanged) fetchContextCapacity(true); });
  window.addEventListener("pinkie:session-selected", () => { fetchContextCapacity(currentSessionKey() === usageKey); renderContextViewer(); });
  window.addEventListener("pinkie:sidebar-gateway-ready", () => { fetchContextCapacity(true); });
  window.__laolaoContextCompact = {compact, currentSessionKey, contextCapacity, readCompactionState, handleCompactionEvent,
    currentUsage: () => usage,
    seedUsage: (key, session, defaults) => { usageKey = key; sessionInfo = {key, session, result: {defaults}}; usage = withLiveUsage(key, session, defaults); }};
})();
