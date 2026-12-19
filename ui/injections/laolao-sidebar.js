/* 来啦～老弟 · 侧边栏分组管理
   功能：置顶 / 文件夹项目 / 最近会话 / 搜索与归档恢复。
   必须在应用模块包之前加载（包装 WebSocket 以复用已认证的网关连接）。 */
(() => {
  "use strict";

  /* ---------- 0. 捕获网关 WebSocket，复用其认证 ---------- */
  const NativeWS = window.WebSocket;
  // 网关要求每条连接的第一条请求必须是 App 自己的 connect；connect 认证完成前插进去的任何请求，
  // 都会被回「invalid handshake: first request must be connect」并断开，App 只好重连。
  // 所以 gwSocket 只指向网关已经接受（connect 回了 ok）、还开着的连接；没握手完，gwRequest 照旧重试。
  let gwSocket = null;
  const connectIds = new WeakMap();
  const pending = new Map();
  const messageText=value=>{
    if(typeof value==='string')return value;
    if(Array.isArray(value))return value.map(part=>typeof part==='string'?part:(part?.type==='text'||part?.type==='input_text'?part.text||part.content||'':'')).join(' ');
    if(value&&typeof value==='object')return messageText(value.content??value.text??value.message??'');
    return '';
  };
  const reasoningJobs = new Map();
  const reasoningTierKey = (sessionKey) => `laolao:reasoning-enhance:v1:${sessionKey}`;

  function reasoningTier(sessionKey) {
    if (!/^agent:(main|project|thinking|learning|unrestricted|metre):/.test(String(sessionKey || ""))) return "";
    try {
      const tier = localStorage.getItem(reasoningTierKey(sessionKey));
      return tier === "max" || tier === "ultra" ? tier : "";
    } catch { return ""; }
  }

  // 输入框滑块上选的那一档（9 档之一）和它实际发出去的原生等级；见 laolao-model-picker.js。
  const effortChoiceKey = (sessionKey) => `pinkie:effort-choice:v1:${sessionKey}`;
  function effortChoice(sessionKey) {
    try { return JSON.parse(localStorage.getItem(effortChoiceKey(sessionKey)) || "null") || null; } catch { return null; }
  }
  // 要不要在发送前登记做法：Max / Ultra / Adaptive，或者所选档位当前模型原生做不到（往上补、往下补）。
  function effortLevel(sessionKey) {
    if (!/^agent:(main|project|thinking|learning|unrestricted|metre):/.test(String(sessionKey || ""))) return "";
    const enhanced = reasoningTier(sessionKey);
    if (enhanced) return enhanced;
    const choice = effortChoice(sessionKey);
    const level = String(choice?.tier || "");
    if (!level) return "";
    if (level === "adaptive") return level;
    return choice.backend && choice.backend !== level ? level : "";
  }

  function emitReasoningProgress(detail) {
    document.dispatchEvent(new CustomEvent("pinkie:reasoning-preparing", {detail}));
  }

  // Max / Ultra 的交付验收在回答结束后进行：跟着后端状态显示「核对中 / 修正中 / 通过」。
  const reviewWatchers = new Map();
  const REVIEW_TEXT = {
    reviewing: () => "碧琪在核对交付",
    fixing: (status) => `发现 ${status.issues || 1} 处问题，正在修正`,
    passed: () => "交付核对通过",
    fixed: () => "已按核对结果修正",
    unresolved: (status) => `核对后仍有 ${status.issues || 1} 处问题，回复里已说明`,
  };
  function watchReview(sessionKey, requestId, tier) {
    clearTimeout(reviewWatchers.get(sessionKey));
    const label = {ultra: "Ultra", max: "Max", xhigh: "XHigh", adaptive: "Adaptive", boost: "加强档", full: "全开档", marathon: "长跑档"}[tier] || "Max";
    const deadline = Date.now() + 15 * 60_000;
    const tick = async () => {
      let status = {};
      try { status = await gwRequest("pinkie.reasoning.status", {sessionKey}, 10_000) || {}; } catch {}
      if (requestId && status.requestId && status.requestId !== requestId) return;
      const phase = status.phase || "idle";
      const text = REVIEW_TEXT[phase];
      if (text) emitReasoningProgress({active: true, sessionKey, requestId, tier, phase, text: `${label} · ${text(status)}`, cancellable: phase === "reviewing" || phase === "fixing"});
      else emitReasoningProgress({active: false, sessionKey, requestId});
      if (["passed", "fixed", "unresolved"].includes(phase)) {
        reviewWatchers.set(sessionKey, setTimeout(() => emitReasoningProgress({active: false, sessionKey, requestId}), phase === "unresolved" ? 5000 : 2600));
        return;
      }
      if (["idle", "skipped", "unchecked"].includes(phase) && Date.now() > deadline - 14 * 60_000) return;
      // 长跑档可能做很久：没到验收阶段就慢一点问。
      if (Date.now() < deadline) reviewWatchers.set(sessionKey, setTimeout(tick, phase === "answering" ? 8000 : 4000));
    };
    reviewWatchers.set(sessionKey, setTimeout(tick, 4000));
  }

  function cancelReasoning(sessionKey, requestId = "") {
    const job = reasoningJobs.get(sessionKey);
    if (!job) {
      if (!reviewWatchers.has(sessionKey)) return;
      clearTimeout(reviewWatchers.get(sessionKey));
      reviewWatchers.delete(sessionKey);
      void gwRequest("pinkie.reasoning.cancel", {sessionKey, requestId}, 10_000).catch(() => {});
      emitReasoningProgress({active: false, sessionKey, requestId});
      return;
    }
    if (requestId && job.requestId !== requestId) return;
    job.cancelled = true;
    emitReasoningProgress({active: false, sessionKey, requestId: job.requestId});
    void gwRequest("pinkie.reasoning.cancel", {sessionKey, requestId: job.requestId}, 12_000).catch(() => {});
  }

  document.addEventListener("pinkie:reasoning-cancel", (event) => {
    const {sessionKey, requestId} = event.detail || {};
    if (!reasoningJobs.has(sessionKey)) return;
    cancelReasoning(sessionKey, requestId);
  });
  window.addEventListener("pinkie:session-selected", (event) => {
    const selected = event.detail?.sessionKey;
    if (!selected) return;
    for (const key of reasoningJobs.keys()) if (key !== selected) cancelReasoning(key);
  });

  function sniff(ws) {
    ws.addEventListener("message", (ev) => {
      let msg;
      try { msg = JSON.parse(ev.data); } catch { return; }
      // One shared, read-only feed of live gateway events (thinking, tool,
      // lifecycle, approvals) for the chat injections. They never parse the
      // socket themselves and never mutate the payload.
      if (msg?.type === 'event' && msg.event) {
        window.dispatchEvent(new CustomEvent('pinkie:gateway-event', {detail: {event: msg.event, payload: msg.payload}}));
      }
      if(msg?.type==='event' && (msg.event === 'sessions.changed' || msg.event==='chat'&&['final','error','aborted'].includes(msg.payload?.state))){
        window.dispatchEvent(new Event('laolao:sessions-changed'));
      }
      if (msg?.type === 'res' && !msg.ok) {
        const errorText = String(msg.error?.message || msg.errorMessage || msg.error || '');
        if (/session history is rebuilding|transcript projection is rebuilding|projection is rebuilding|UNAVAILABLE/i.test(errorText)) {
          window.dispatchEvent(new CustomEvent('pinkie:history-rebuilding', {
            detail: {method: msg.method || '', message: errorText},
          }));
        }
      }
      if (!msg || msg.type !== "res" || !msg.id) return;
      if (msg.ok && msg.id === connectIds.get(ws)) {
        gwSocket = ws;
        if (msg.payload?.features?.methods?.includes('sessions.subscribe')) {
          void gwRequest('sessions.subscribe', {}).catch(() => {});
        }
        window.dispatchEvent(new Event('pinkie:sidebar-gateway-ready'));
      }
      const entry = pending.get(msg.id);
      if (!entry) return;
      pending.delete(msg.id);
      clearTimeout(entry.timer);
      if (msg.ok) entry.resolve(msg.payload);
      else entry.reject(new Error((msg.error && msg.error.message) || "gateway error"));
    });
  }

  window.WebSocket = function (url, protocols) {
    const ws = protocols !== undefined ? new NativeWS(url, protocols) : new NativeWS(url);
    try {
      // The harness serves the page and its fake gateway from one origin.
      let sameOrigin = false;
      try { sameOrigin = new URL(String(url), location.href).host === location.host; } catch {}
      if (/18789/.test(String(url)) || sameOrigin) {
        // 正在用的那条连接断了：告诉各处（总控台据此立刻标「断线」，不再显示成还在跑）。重连成功另有 pinkie:sidebar-gateway-ready。
        ws.addEventListener("close", () => { if (gwSocket === ws) { gwSocket = null; window.dispatchEvent(new Event('pinkie:sidebar-gateway-lost')); } });
        sniff(ws);
        const send = ws.send.bind(ws);
        const sendQueues = new Map();
        const abortVersions=new Map();
        const respond=(id,ok,body)=>ws.dispatchEvent(new MessageEvent('message',{data:JSON.stringify(ok?{type:'res',id,ok:true,payload:body}:{type:'res',id,ok:false,error:{code:'INVALID_REQUEST',message:body}})}));
        ws.send = function(data) {
          let request;try { request=JSON.parse(data); } catch { return send(data); }
          if(request?.type==='req'){
            if(request.method==='connect')connectIds.set(ws,request.id);
            // 没在这条连接上见过 connect，App 却已经在发普通请求：它的握手已经完成，连接可用。
            else if(!connectIds.has(ws))gwSocket=ws;
          }
          if(request.type==='req'&&['chat.abort','sessions.abort'].includes(request.method)){
            const key=request.params?.sessionKey||request.params?.key;
            abortVersions.set(key,(abortVersions.get(key)||0)+1);
            cancelReasoning(key);
            // 用户停止：先在同一条连接上告诉看门狗「这是用户自己停的」，再发 abort。
            // 停止键和上游断流都会落成 aborted，看门狗只等 200ms 的取消信号；取消请求若排在
            // abort 后面（同一连接上网关先处理完 abort），停下的这一轮会被当成故障自动续接。
            if(key)for(const method of ['pinkie.watchdog.cancel','pinkie.shell.cancel'])try{send(JSON.stringify({type:'req',id:'pinkie-stop-'+Date.now()+'-'+Math.random().toString(36).slice(2),method,params:{sessionKey:key}}));}catch{}
            return send(data);
          }
          if (request.type === 'req' && ['chat.send', 'sessions.send', 'sessions.steer'].includes(request.method)
              && /:subagent:/i.test(request.params?.sessionKey || request.params?.key || '')) return respond(request.id, false, '分身会话只读');
          if(request.type!=='req'||!['chat.send','sessions.send'].includes(request.method)) return send(data);
          const key=request.params?.sessionKey||request.params?.key;
          const version=abortVersions.get(key)||0;
          // Finish the authenticated binding before the model can receive this
          // message. A failed binding returns an ordinary RPC error to the UI.
          const prior = sendQueues.get(key) || Promise.resolve();
          const queued = prior.catch(()=>{}).then(async()=>{
            let stage = 'project';
            let job = null;
            try {
              await ensureProjectScope(key);
              stage = 'workbench';
              await window.__pinkieWorkbench?.flushContext?.(key);
              if((abortVersions.get(key)||0)!==version)throw new Error('发送已取消');
              // I6：! 开头的命令在这里交给网关 pinkie.shell.run，不再往下发给模型（laolao-composer-bang.js）。
              const bang = await window.Pinkie?.composerBang?.intercept?.(key, request, (ok, body) => respond(request.id, ok, body));
              if (bang === true) return;
              if (bang === 'rewrite') data = JSON.stringify(request);
              const tier = effortLevel(key);
              const enhanced = tier === 'max' || tier === 'ultra';
              const message = messageText(request.params?.message).trim();
              if (tier && message && !message.startsWith('/')) {
                stage = 'reasoning';
                if (message.length > 12_000) {
                  if (enhanced) throw new Error('消息太长，增强推演没有启动；请缩短或先关闭增强档位');
                } else {
                  const requestId = request.id || window.crypto?.randomUUID?.() || `reasoning-${Date.now()}`;
                  job = {requestId, cancelled: false};
                  reasoningJobs.set(key, job);
                  emitReasoningProgress({active: true, sessionKey: key, requestId, tier});
                  // 对话历史由后端在这一轮开始时自己取，这里不再多等一次 chat.history。
                  let prepared = null;
                  try {
                    // Keep the legacy field while the App and gateway reload at different times.
                    prepared = await gwRequest('pinkie.reasoning.prepare', {sessionKey: key, requestId, level: tier, tier, message}, 30_000);
                  } catch (error) {
                    // Max / Ultra 没登记上就不发，免得以为核对过；其他档位只是少了补充，照常发送。
                    if (enhanced) throw error;
                  }
                  if (enhanced && !prepared?.prepared) throw new Error('交付验收没有开启');
                  if (job.cancelled || (abortVersions.get(key)||0)!==version) throw new Error('增强推演已取消');
                  // Fixed-effort sources route by endpoint. Adaptive may also
                  // choose a native effort for this message; retain the UI tier.
                  if (prepared?.model || (prepared?.recipe?.kind === 'adaptive' && prepared.thinkingLevel)) {
                    const agentId = String(key).match(/^agent:([^:]+):/)?.[1];
                    try {
                      await gwRequest('sessions.patch', {key, ...(agentId ? {agentId} : {}), thinkingLevel: prepared.thinkingLevel, ...(prepared.model ? {model: prepared.model} : {})}, 15_000);
                      const choice = effortChoice(key);
                      if (choice) localStorage.setItem(effortChoiceKey(key), JSON.stringify({...choice, backend: prepared.thinkingLevel, ...(prepared.model ? {model: prepared.model} : {})}));
                    } catch (error) {
                      if (prepared.model) {
                        cancelReasoning(key, requestId);
                        throw new Error('模型档位路由未确认：' + error.message);
                      }
                      /* 原生参数改不了时保留原来的发送方式。 */
                    }
                  }
                  if (prepared?.prepared && prepared.mode === 'delivery-review') job.review = {requestId, tier};
                }
              }
              send(data);
              if (job?.review) watchReview(key, job.review.requestId, job.review.tier);
              else {
                // 思考强度档位（加强 / 全开 / 长跑）在整个任务结束后也做交付验收。
                let workTier = '';
                try { workTier = localStorage.getItem(`laolao:deep-think-tier:${key}`) || ''; } catch {}
                if (['boost', 'full', 'marathon'].includes(workTier) && message && !message.startsWith('/')) watchReview(key, '', workTier);
              }
            }
            catch(error) {
              const message = stage === 'reasoning' ? '增强推演未完成：'+error.message : stage === 'workbench' ? '工作台现场尚未同步：'+error.message : '项目目录尚未确认：'+error.message;
              toast('没有发送：'+message);
              respond(request.id, false, message);
            } finally {
              if (job && reasoningJobs.get(key) === job) reasoningJobs.delete(key);
              if (job) emitReasoningProgress({active: false, sessionKey: key, requestId: job.requestId});
            }
          });
          sendQueues.set(key, queued);
          void queued.finally(() => { if (sendQueues.get(key) === queued) sendQueues.delete(key); });
        };
      }
    } catch {}
    return ws;
  };
  window.WebSocket.prototype = NativeWS.prototype;
  for (const k of ["CONNECTING", "OPEN", "CLOSING", "CLOSED"]) {
    window.WebSocket[k] = NativeWS[k];
  }

  function gwRequest(method, params, timeoutMs = 12000) {
    return new Promise((resolve, reject) => {
      let attempts = 0;
      const trySend = () => {
        if (gwSocket && gwSocket.readyState === 1) {
          const id =
            window.crypto && crypto.randomUUID
              ? crypto.randomUUID()
              : `${Date.now()}-${Math.random()}`;
          const timer = setTimeout(() => {
            pending.delete(id);
            reject(new Error("gateway timeout"));
          }, timeoutMs);
          pending.set(id, { resolve, reject, timer });
          gwSocket.send(JSON.stringify({ type: "req", id, method, params: params || {} }));
        } else if (attempts++ < 60) {
          setTimeout(trySend, 250);
        } else {
          reject(new Error("gateway socket unavailable"));
        }
      };
      trySend();
    });
  }

  /* ---------- 1. 状态与模式隔离（localStorage） ----------
     每个模式有独立 agent、会话、置顶、项目与文件夹绑定。旧版共享
     数据只迁移一次，并按会话所属 agent 拆开；旧 key 留着作为恢复副本。 */
  const MODES = ["chat", "project", "thinking", "learning", "unrestricted", "metre"];
  const MODE_AGENT = { chat: "main", project: "project", thinking: "thinking", learning: "learning", unrestricted: "unrestricted", metre: "metre" };
  const AGENT_MODE = Object.fromEntries(Object.entries(MODE_AGENT).map(([mode, agent]) => [agent, mode]));
  const LEGACY_LS_KEY = "laolao.sidebar.v1";
  const MIGRATION_KEY = "laolao.sidebar.v2.migrated";
  const storageKey = (mode) => `laolao.sidebar.v2.${mode}`;
  const emptyState = () => ({ pins: [], projects: {}, projectFolders: {}, collapsed: {} });

  const normalizeState = (value) => ({
    pins: Array.isArray(value?.pins) ? value.pins.filter((key) => typeof key === "string") : [],
    projects: value?.projects && typeof value.projects === "object"
      ? Object.fromEntries(Object.entries(value.projects).map(([name, keys]) => [
        name,
        Array.isArray(keys) ? keys.filter((key) => typeof key === "string") : [],
      ]))
      : {},
    projectFolders: value?.projectFolders && typeof value.projectFolders === "object"
      ? Object.fromEntries(Object.entries(value.projectFolders).filter(([, path]) => typeof path === "string" && path))
      : {},
    collapsed: value?.collapsed && typeof value.collapsed === "object" ? value.collapsed : {},
  });

  const modeForSession = (key) => {
    const session = String(key || "");
    if (/^agent:roles:pinkie-child:[^:\s]+$/.test(session)) return "metre";
    const agent = session.match(/^agent:([^:]+):/)?.[1];
    return AGENT_MODE[agent] || null;
  };

  const pageSessionKey = () => {
    const routed = new URL(location.href).searchParams.get("session") || "";
    if (routed) return routed;
    const activeRow = document.querySelector(".sidebar-recent-session--active[data-session-key]");
    if (activeRow?.dataset.sessionKey) return activeRow.dataset.sessionKey;
    return document.querySelector("openclaw-app-shell")?.context?.gateway?.snapshot?.sessionKey || "";
  };

  const currentModeId = () => {
    const presented = document.documentElement.getAttribute("data-laolao-mode");
    if (MODES.includes(presented)) return presented;
    const fromSession = modeForSession(pageSessionKey());
    if (fromSession) return fromSession;
    const stored = localStorage.getItem("laolao:active-mode");
    return MODES.includes(stored) ? stored : "chat";
  };

  const readModeState = (mode) => {
    try {
      const raw = localStorage.getItem(storageKey(mode));
      return raw ? normalizeState(JSON.parse(raw)) : emptyState();
    } catch {
      return emptyState();
    }
  };

  const writeModeState = (mode, value) => {
    try { localStorage.setItem(storageKey(mode), JSON.stringify(value)); } catch {}
  };

  const migrateLegacyState = () => {
    if (localStorage.getItem(MIGRATION_KEY) === "1") return;
    const byMode = Object.fromEntries(MODES.map((mode) => [mode, readModeState(mode)]));
    try {
      const legacyRaw = localStorage.getItem(LEGACY_LS_KEY);
      if (legacyRaw) {
        const legacy = normalizeState(JSON.parse(legacyRaw));
        const fallbackMode = currentModeId();
        for (const key of legacy.pins) {
          const mode = modeForSession(key) || fallbackMode;
          if (!byMode[mode].pins.includes(key)) byMode[mode].pins.push(key);
        }
        for (const [name, keys] of Object.entries(legacy.projects)) {
          const buckets = new Map();
          for (const key of keys) {
            const mode = modeForSession(key) || fallbackMode;
            if (!buckets.has(mode)) buckets.set(mode, []);
            buckets.get(mode).push(key);
          }
          if (!buckets.size) buckets.set(fallbackMode, []);
          for (const [mode, modeKeys] of buckets) {
            const existing = byMode[mode].projects[name] || [];
            byMode[mode].projects[name] = [...new Set([...existing, ...modeKeys])];
          }
          const folderOwner = modeForSession(keys[0]) || fallbackMode;
          if (legacy.projectFolders[name] && !byMode[folderOwner].projectFolders[name]) {
            byMode[folderOwner].projectFolders[name] = legacy.projectFolders[name];
          }
        }
        for (const mode of MODES) {
          byMode[mode].collapsed = { ...legacy.collapsed, ...byMode[mode].collapsed };
        }
      }
      for (const mode of MODES) writeModeState(mode, byMode[mode]);
      localStorage.setItem(MIGRATION_KEY, "1");
    } catch {}
  };

  migrateLegacyState();
  let stateMode = currentModeId();
  let state = readModeState(stateMode);
  const save = () => writeModeState(stateMode, state);

  const syncModeState = () => {
    const nextMode = currentModeId();
    if (nextMode === stateMode) return false;
    save();
    stateMode = nextMode;
    state = readModeState(stateMode);
    sessionIndex = null;
    return true;
  };

  const projectOf = (key) => {
    for (const [name, keys] of Object.entries(state.projects)) {
      if (Array.isArray(keys) && keys.includes(key)) return name;
    }
    return null;
  };

  let scopeLabelSignature='';
  const scopeBindings=new Map();
  const scopeErrors=new Map();
  async function ensureProjectScope(key) {
    const mode=modeForSession(key);if(!mode)return null;
    const snapshot=readModeState(mode);
    const name=Object.keys(snapshot.projects).find(n=>snapshot.projects[n].includes(key));
    const folder=name?snapshot.projectFolders[name]:null;
    if(name&&!folder) throw new Error('「'+name+'」还只是会话分组，请先选择项目文件夹。');
    if(!folder&&!scopeBindings.has(key))return null;
    let result;
    try{result=await gwRequest('pinkie.project.bind',{key,path:folder||null,name:name||''},15000);}
    catch(error){
      // 项目文件夹所在的盘不在了（Windows 上常见：U 盘拔了、盘符变了）。项目模式照旧拦下，
      // 免得在别的目录里改文件；学习、想法等模式只把文件夹当参考，照常发送，标签里说明原因。
      if(mode==='project'||!/项目文件夹不在了|目录无法解析/.test(error?.message||''))throw error;
      scopeErrors.set(key,error.message);showScope(key,null,error.message);return null;
    }
    scopeBindings.set(key,result.binding);scopeErrors.delete(key);showScope(key,result.binding);return result.binding;
  }
  function showScope(key,binding,error='') {
    if(pageSessionKey()!==key)return;
    const host=document.querySelector('.agent-chat__input');if(!host)return;
    const text=error?'项目未就绪 · '+error:binding?'当前项目 · '+binding.root:'未绑定项目文件夹';
    const signature=key+'|'+text;
    let label=document.getElementById('laolao-project-scope');
    if(label&&label.parentElement===host&&scopeLabelSignature===signature)return;
    if(!label){label=document.createElement('div');label.id='laolao-project-scope';label.setAttribute('role','status');}
    label.textContent=text;label.title=text;label.dataset.error=error?'true':'false';label.dataset.bound=binding?'true':'false';
    if(label.parentElement!==host)host.prepend(label);scopeLabelSignature=signature;
  }
  let checkedScope='';
  let scopeRetryAt=0;
  function refreshScopeLabel() {
    const key=pageSessionKey();if(!modeForSession(key))return;
    const project=projectOf(key);const folder=project&&state.projectFolders[project];
    const signature=key+'|'+(folder||'');
    if(checkedScope===signature){showScope(key,scopeBindings.get(key),scopeErrors.get(key));if(!scopeErrors.has(key)||Date.now()<scopeRetryAt)return;}
    checkedScope=signature;
    gwRequest('pinkie.project.bind',{key,path:folder||null,name:project||''},15000)
      .then(result=>{scopeBindings.set(key,result.binding);scopeErrors.delete(key);showScope(key,result.binding);})
      .catch(error=>{scopeErrors.set(key,'目录保护未连接，请重新打开 App');scopeRetryAt=Date.now()+15000;showScope(key,null,scopeErrors.get(key));});
  }

  // Workbench folder selection also updates the chat's project label immediately.
  window.addEventListener('pinkie:project-scope-changed', event => {
    if (event.detail?.key && event.detail.key !== pageSessionKey()) return;
    checkedScope = '';
    refreshScopeLabel();
  });

  /* 原生 agentSelection 先过滤，class 隐藏再兜底，避免任何一帧串出
     其他模式的会话。 */

  const currentModeAgent = () => MODE_AGENT[stateMode] || "main";

  const rowAgent = (row) => {
    const key = row.dataset.sessionKey
      || new URLSearchParams(
        (row.querySelector("a.sidebar-recent-session__link")?.getAttribute("href") || "").split("?")[1] || ""
      ).get("session")
      || "";
    const match = key.match(/^agent:([^:]+):/);
    return match ? match[1] : "";
  };

  function applyModeFilter(section) {
    const agent = currentModeAgent();
    try {
      const sel = document.querySelector("openclaw-app-shell")?.context?.agentSelection;
      if (sel && typeof sel.set === "function" && sel.state && sel.state.selectedId !== agent) {
        sel.set(agent);
      }
    } catch {}
    section.querySelectorAll(".sidebar-recent-session.session-row-host").forEach((row) => {
      const ra = rowAgent(row);
      row.classList.toggle("laolao-mode-hidden", ra !== agent);
    });
    // 分组计数按可见行重算 + 空态提示区分
    for (const g of section.querySelectorAll("[data-laolao-group]")) {
      const list = g.querySelector(":scope > .laolao-group__list");
      if (!list) continue;
      const visible = list.querySelectorAll(".sidebar-recent-session:not(.laolao-mode-hidden)").length;
      const countEl = g.querySelector(".laolao-group__count");
      if (countEl) countEl.textContent = visible ? String(visible) : "";
      if (g.dataset.laolaoGroup === "__pins") g.style.display = visible ? "" : "none";
      const empty = list.querySelector(".laolao-group__empty");
      const hasAnyRow = !!list.querySelector(".sidebar-recent-session");
      if (hasAnyRow && !visible) {
        if (empty) empty.textContent = "该模式下暂无会话";
        else {
          const emptyEl = document.createElement("div");
          emptyEl.className = "laolao-group__empty";
          emptyEl.textContent = "该模式下暂无会话";
          list.appendChild(emptyEl);
        }
      } else if (empty && visible) {
        empty.remove();
      }
    }
  }

  /* ---------- 2. 图标 ---------- */
  const svg = (path) =>
    `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${path}</svg>`;
  const ICONS = {
    pin: svg('<path d="M9 4h6l1 6 3 3v2H5v-2l3-3z"/><path d="M12 15v6"/>'),
    folder: svg('<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>'),
    plus: svg('<path d="M12 5v14M5 12h14"/>'),
    more: svg('<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>'),
    trash: svg('<path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14M10 11v6M14 11v6"/>'),
    archive: svg('<path d="M4 7h16v12H4z"/><path d="M3 4h18v3H3zM9 11h6"/>'),
    restore: svg('<path d="M4 11a8 8 0 1 0 2-5.3L4 8"/><path d="M4 3v5h5"/>'),
    chevron: svg('<path d="M6 9l6 6 6-6"/>'),
    close: svg('<path d="M18 6L6 18M6 6l12 12"/>'),
    external: svg('<path d="M14 4h6v6M20 4l-9 9"/><path d="M18 13v5a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h5"/>'),
    copy: svg('<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M15 9V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h3"/>'),
  };

  /* ---------- 3. 通用浮层：菜单 / 弹窗 / Toast ---------- */
  let activeMenu = null;
  function closeMenu() { activeMenu?.keys?.abort(); activeMenu?.remove(); activeMenu = null; }
  document.addEventListener("pointerdown", (e) => {
    if (activeMenu && !activeMenu.contains(e.target) && !e.target.closest(".laolao-row-btn")) closeMenu();
  }, true);
  function openMenu(anchor, build, sessionKeys = false) {
    closeMenu();
    const menu = Object.assign(document.createElement("div"), {className: "laolao-menu"});
    build(menu); document.body.appendChild(menu);
    const rect = anchor.getBoundingClientRect(), {width, height} = menu.getBoundingClientRect(), below = rect.bottom + 6;
    menu.style.left = Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8)) + "px";
    menu.style.top = (below + height <= window.innerHeight - 8 ? below : Math.max(8, rect.top - height - 6)) + "px";
    activeMenu = menu;
    if (!sessionKeys || anchor !== document.activeElement || !anchor.matches(':focus-visible')) return;
    const href = location.href, isItem = el => el.parentElement === menu && el.matches('.laolao-menu__item');
    const items = () => [...menu.querySelectorAll('button:enabled:not([inert],[hidden],[aria-disabled="true"])')]
      .filter(el => isItem(el) && el.getClientRects().length && getComputedStyle(el).visibility === 'visible');
    const signal = (menu.keys = new AbortController()).signal;
    document.addEventListener('focusin', e => { if (menu === activeMenu && !menu.contains(e.target) && menu.querySelector('.laolao-menu__item')) closeMenu(); }, {signal});
    // Handle Escape before the narrow drawer, but never intercept inline rename or other menus.
    window.addEventListener('keydown', e => {
      if (!isItem(e.target) || e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
      if (e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return;
      if (e.repeat && e.key === 'Enter') { e.preventDefault(); return; }
      if (!['Escape','ArrowUp','ArrowDown','Home','End'].includes(e.key)) return;
      e.preventDefault(); e.stopImmediatePropagation();
      if (e.key === 'Escape') { closeMenu(); if (anchor.isConnected && href === location.href) anchor.focus({preventScroll: true}); return; }
      const list = items(), i = list.indexOf(e.target), n = list.length;
      list[({Home: 0, End: n - 1, ArrowUp: (i + n - 1) % n, ArrowDown: (i + 1) % n})[e.key]]?.focus();
    }, {capture: true, signal});
    items()[0]?.focus({preventScroll: true});
  }
  function menuItem(menu, icon, label, onClick) {
    const btn = Object.assign(document.createElement("button"), {type: "button", className: "laolao-menu__item", innerHTML: (icon || "") + "<span></span>"});
    btn.setAttribute("aria-label", label);
    btn.querySelector("span").textContent = label;
    btn.addEventListener("click", (e) => { e.stopPropagation(); onClick(); });
    return menu.appendChild(btn);
  }

  function showModal({ title, body, dangerText, busyText = "处理中…", onConfirm }) {
    const mask = document.createElement("div");
    mask.className = "laolao-modal-mask";
    mask.innerHTML = `
      <div class="laolao-modal" role="dialog" aria-modal="true">
        <h3 class="laolao-modal__title"></h3>
        <p class="laolao-modal__body"></p>
        <p class="laolao-modal__error" role="status" hidden></p>
        <div class="laolao-modal__buttons">
          <button type="button" class="laolao-modal__btn" data-act="cancel">取消</button>
          <button type="button" class="laolao-modal__btn laolao-modal__btn--danger" data-act="ok"></button>
        </div>
      </div>`;
    mask.querySelector(".laolao-modal__title").textContent = title;
    mask.querySelector(".laolao-modal__body").textContent = body;
    const okBtn = mask.querySelector('[data-act="ok"]');
    const errorEl = mask.querySelector('.laolao-modal__error');
    okBtn.textContent = dangerText;
    mask.querySelector('[data-act="cancel"]').addEventListener("click", () => mask.remove());
    mask.addEventListener("pointerdown", (e) => { if (e.target === mask) mask.remove(); });
    okBtn.addEventListener("click", async () => {
      okBtn.disabled = true;
      okBtn.textContent = busyText;
      errorEl.hidden = true;
      try {
        await onConfirm();
        mask.remove();
      } catch (error) {
        errorEl.textContent = error?.message || "操作失败，请稍后再试";
        errorEl.hidden = false;
        okBtn.disabled = false;
        okBtn.textContent = dangerText;
      }
    });
    document.body.appendChild(mask);
  }

  let toastTimer = null;
  function toast(text) {
    let el = document.querySelector(".laolao-toast");
    if (!el) {
      el = document.createElement("div");
      el.className = "laolao-toast";
      el.setAttribute("role", "status");
      el.setAttribute("aria-live", "polite");
      document.body.appendChild(el);
    }
    el.textContent = text;
    requestAnimationFrame(() => el.classList.add("laolao-toast--show"));
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("laolao-toast--show"), 2600);
  }
  // 全部注入功能共用一个通知出口，避免同一操作同时叠出多枚 toast。
  window.__laolaoToast = toast;
  window.addEventListener("laolao:toast", (event) => {
    const message = event?.detail?.message;
    if (typeof message === "string" && message.trim()) toast(message);
  });

  /* ---------- 3.1 原生文件夹项目桥 ---------- */
  const folderRequests = new Map();

  window.__laolaoProjectFolderResult = (payload) => {
    if (!payload || typeof payload !== "object") return;
    const request = folderRequests.get(payload.requestId);
    if (!request) return;
    folderRequests.delete(payload.requestId);
    clearTimeout(request.timer);
    request.resolve(payload);
  };

  function requestNativeFolder(path) {
    const bridge = window.webkit?.messageHandlers?.laolaoProjectFolder;
    if (!bridge) {
      return window.PinkieSessionList?.chooseFolder(path,gwRequest) || Promise.resolve(null);
    }
    const requestId = window.crypto?.randomUUID?.() || `${Date.now()}-${Math.random()}`;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        folderRequests.delete(requestId);
        toast("文件夹选择没有响应，再试一次吧");
        resolve(null);
      }, 120000);
      folderRequests.set(requestId, { resolve, timer });
      bridge.postMessage({ action: "choose", requestId, path: path || "" });
    });
  }

  function revealNativeFolder(path) {
    const bridge = window.webkit?.messageHandlers?.laolaoProjectFolder;
    if (!bridge || !path) return toast("这个项目还没有关联文件夹");
    bridge.postMessage({ action: "reveal", path });
  }

  function uniqueProjectName(base) {
    const clean = String(base || "新项目").trim() || "新项目";
    if (!state.projects[clean]) return clean;
    let number = 2;
    while (state.projects[`${clean} ${number}`]) number += 1;
    return `${clean} ${number}`;
  }

  async function addFolderProject(existingName, options={}) {
    const ownerMode=stateMode;
    if(existingName&&state.projectFolders[existingName]&&state.projects[existingName]?.length){toast('已有会话的项目目录固定不变。换目录请新建项目，避免混用记录。');return;}
    const currentPath = existingName ? state.projectFolders[existingName] : "";
    const result = await requestNativeFolder(currentPath);
    if (!result || result.cancelled || !result.path) return;
    if(stateMode!==ownerMode){toast('模式已切换，未把文件夹添加到其他模式');return;}
    try{const validated=await gwRequest('pinkie.project.validate',{path:result.path});result.path=validated.path;}catch(error){toast('文件夹未添加：'+error.message);return;}
    if(stateMode!==ownerMode){toast('模式已切换，未把文件夹添加到其他模式');return;}

    const duplicate = Object.entries(state.projectFolders)
      .find(([name, path]) => path === result.path && name !== existingName);
    if (duplicate) {
      toast(`这个文件夹已经是「${duplicate[0]}」`);
      return duplicate[0];
    }

    let projectName=existingName;
    if (existingName) {
      state.projectFolders[existingName] = result.path;
      toast(`「${existingName}」已换成新的文件夹`);
    } else {
      const name = uniqueProjectName(result.name || result.path.split("/").filter(Boolean).pop());
      projectName=name;
      state.projects[name] = [];
      state.projectFolders[name] = result.path;
      state.collapsed.__projects = false;
      toast(`已添加文件夹项目「${name}」`);
    }
    save();
    schedule();
    // 只有「＋ 打开文件夹」按钮传 bindCurrent；右键菜单、新建项目等入口保持原样，避免误绑当前窗口。
    const currentKey=pageSessionKey();
    if(options.bindCurrent && !existingName && projectName && modeForSession(currentKey)===ownerMode && !projectOf(currentKey)){
      await assignToProject(currentKey, projectName);
      window.dispatchEvent(new CustomEvent('pinkie:project-scope-changed', {detail:{key:currentKey, path:state.projectFolders[projectName]||''}}));
    }
    return projectName;
  }

  async function copyProjectPath(name) {
    const path = state.projectFolders[name];
    if (!path) return;
    try {
      await navigator.clipboard.writeText(path);
      toast("项目路径已复制");
    } catch {
      toast(path);
    }
  }

  function showNameInput(menu, { value = "", placeholder = "项目名称，回车确认", onSubmit }) {
    menu.innerHTML = "";
    const input = document.createElement("input");
    input.className = "laolao-menu__input";
    input.placeholder = placeholder;
    input.value = value;
    input.addEventListener("keydown", async (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        const name = input.value.trim();
        if (!name || input.disabled) return;
        input.disabled = true;
        input.setAttribute("aria-busy", "true");
        try { await onSubmit(name); } finally { closeMenu(); }
      }
      if (event.key === "Escape") closeMenu();
    });
    menu.appendChild(input);
    input.focus();
    input.select();
  }

  function renameProject(oldName, requestedName) {
    const newName = requestedName.trim();
    if (!newName || newName === oldName) return;
    if (state.projects[newName]) return toast(`已经有一个「${newName}」了`);
    state.projects[newName] = state.projects[oldName] || [];
    delete state.projects[oldName];
    if (state.projectFolders[oldName]) {
      state.projectFolders[newName] = state.projectFolders[oldName];
      delete state.projectFolders[oldName];
    }
    const oldCollapseKey = `proj:${oldName}`;
    if (oldCollapseKey in state.collapsed) {
      state.collapsed[`proj:${newName}`] = state.collapsed[oldCollapseKey];
      delete state.collapsed[oldCollapseKey];
    }
    save();
    schedule();
    toast(`项目已改名为「${newName}」`);
  }

  function removeProject(name) {
    delete state.projects[name];
    delete state.projectFolders[name];
    delete state.collapsed[`proj:${name}`];
    save();
    schedule();
    toast(`已移除「${name}」，里面的会话仍然保留`);
  }

  function openProjectSettings(anchor, name) {
    openMenu(anchor, (menu) => {
      const path = state.projectFolders[name];
      const info = document.createElement("div");
      info.className = "laolao-menu__project-path";
      info.textContent = path || "仅会话分组 · 尚未选择文件夹";
      info.title = path || "";
      menu.appendChild(info);

      menuItem(menu, ICONS.folder, "项目设置…", () => {
        closeMenu();
        if (window.PinkieArtifacts?.openProjectSettings) void window.PinkieArtifacts.openProjectSettings(name, path || "");
        else toast("项目设置正在准备中");
      });
      if (path) {
        menuItem(menu, ICONS.external, "在 Finder 中显示", () => {
          revealNativeFolder(path);
          closeMenu();
        });
        menuItem(menu, ICONS.copy, "复制文件夹路径", () => {
          copyProjectPath(name);
          closeMenu();
        });
      }
      menuItem(menu, ICONS.folder, path ? "重新选择文件夹…" : "选择文件夹…", async () => {
        closeMenu();
        await addFolderProject(name);
      });
      menuItem(menu, ICONS.plus, "重命名项目…", () => {
        showNameInput(menu, { value: name, onSubmit: (nextName) => renameProject(name, nextName) });
      });
      const divider = document.createElement("div");
      divider.className = "laolao-menu__divider";
      menu.appendChild(divider);
      menuItem(menu, ICONS.close, "移除项目（保留会话）", () => {
        removeProject(name);
        closeMenu();
      });
    });
  }

  const creatingSessions=new Map();
  async function createProjectSession(name, options = {}) {
    if(name&&!state.projectFolders[name]){toast('请先为「'+name+'」选择项目文件夹');return;}
    const agentId = currentModeAgent();
    const workbench = window.__pinkieWorkbench?.state;
    // plain：首页发第一句话用的干净新会话——不进项目组，也不继承工作台的文件夹。
    const inheritedFolder = !name && !options.plain && workbench?.visible && workbench.info?.bound && workbench.key === pageSessionKey() && workbench.info.agentId === agentId
      ? {path:workbench.root,name:workbench.info.name || '当前项目'} : null;
    const ownerMode=stateMode,ownerState=state;
    // quiet + stay：首页预先备好的那个空白新会话——不弹提示，也不自己跳过去（首页决定什么时候换）。
    const operation=ownerMode+'|'+(name||'')+(options.stay?'|stay':'');
    if(creatingSessions.has(operation))return creatingSessions.get(operation);
    const promise=(async()=>{
    try {
      if(name)await gwRequest('pinkie.project.validate',{path:ownerState.projectFolders[name]});
      const listed=await gwRequest('sessions.list',{agentId,limit:1000});
      const labels=new Set((listed.sessions||[]).map(s=>s.label));
      const base=name?`${name} · 新会话`:'新会话';
      let number=1,label=base;
      while(labels.has(label))label=base+' '+(++number);
      const requestedKey=`agent:${agentId}:dashboard:${window.crypto?.randomUUID?.()||Date.now()+'-'+Math.random().toString(16).slice(2)}`;
      let result;
      for(let attempt=0;attempt<5;attempt++){
        try{result=await gwRequest('sessions.create',{agentId,key:requestedKey,label},20000);break;}
        catch(error){if(!/label already in use/i.test(error.message))throw error;label=base+' '+(++number);}
      }
      if(!result)throw new Error('名称正在被使用，请稍后再试');
      const key = result?.key;
      if (!key) throw new Error("missing session key");
      if(name){
        await gwRequest('pinkie.project.bind',{key,path:ownerState.projectFolders[name],name});
        if (!ownerState.projects[name]) ownerState.projects[name] = [];
        if (!ownerState.projects[name].includes(key)) ownerState.projects[name].push(key);
      } else if(inheritedFolder) {
        const bound = await gwRequest('pinkie.project.bind',{key,path:inheritedFolder.path,name:inheritedFolder.name});
        scopeBindings.set(key,bound.binding);
      }
      writeModeState(ownerMode,ownerState);
      window.PinkieSessionList?.invalidate();
      if(stateMode!==ownerMode){if(!options.quiet)toast('项目会话已在原模式建立');return key;}
      sessionIndex = null;
      schedule();
      if(!options.stay)navigateSession(key);
      if(!options.quiet)toast(name?`已在「${name}」中新建会话`:'已新建会话');
      return key;
    } catch (error) {
      if(options.quiet)throw error;
      toast(`新建失败：${error?.message || "请稍后再试"}`);
    }
    })();
    creatingSessions.set(operation,promise);
    try{return await promise;}finally{creatingSessions.delete(operation);}
  }

  function navigateSession(key){
    if(modeForSession(key)!==stateMode)return;
    if(modeForSession(key)==="metre"&&window.__pinkieMetreLock?.isKnownLocked?.()){
      closeNavigationDrawer();
      void window.__pinkieMetreLock.ensureUnlocked();
      return;
    }
    closeNavigationDrawer();
    const current=new URL(window.location.href).searchParams.get('session');
    const requestVisibleSync=()=>window.setTimeout?.(()=>window.dispatchEvent(
      new CustomEvent('pinkie:session-selected',{detail:{sessionKey:key}})
    ),0);
    // Clicking the already-selected row must repair a stale body too. The
    // address bar alone is not proof that the chat pane loaded that session.
    if(current===key){requestVisibleSync();return;}
    const search=`?session=${encodeURIComponent(key)}`;
    const shell=document.querySelector('openclaw-app-shell');
    if(typeof shell?.navigate==='function'){
      // The shell owns drawer cleanup on navigation. Going straight to its
      // context bypasses that cleanup, leaving a full-page scrim over chat.
      // Do not pre-set the global gateway key: the native router/pane switch
      // owns that handoff and an early write can display the previous body
      // under the next session's URL.
      shell.navigate('chat',{search});
    }else if(typeof shell?.context?.navigate==='function'){
      shell.context.navigate('chat',{search});
    }else{
      // Newer OpenClaw builds keep router context private. A normal location
      // assignment reloads the whole document and wrongly replays the App
      // entrance. Popstate changes only the session inside the current mode.
      window.history.pushState(window.history.state,'','/chat'+search);
      window.dispatchEvent(new PopStateEvent('popstate'));
    }
    schedule();
    requestVisibleSync();
  }

  /* The mobile drawer can be active in a narrow single window as well as in
     either split pane. Close the upstream component's state, not only its DOM
     class, whenever a session or window transition could leave its scrim up. */
  const drawerFocusFixAllowed=()=>/^agent:(?:main|project|thinking|learning):/.test(pageSessionKey());
  let drawerFocusShell=null, drawerFocusObserver=null;
  function syncDrawerFocusability(){
    const shell=drawerFocusShell;
    const host=document.querySelector('openclaw-app-shell');
    const nav=shell?.querySelector(':scope > .shell-nav');
    if(!nav||!host)return;
    const root=document.documentElement;
    const split=['data-laolao-workspace-split','data-laolao-workspace-dock','data-laolao-browser-workspace']
      .some(name=>root.getAttribute(name)==='1');
    const hidden=drawerFocusFixAllowed()&&(window.innerWidth<=1100||split)
      &&!host.navDrawerOpen&&!shell.classList.contains('shell--nav-drawer-open');
    // Only remove inert when this guard added it; preserve any other owner's
    // inert state, for example while the application is onboarding.
    if(hidden&&!nav.hasAttribute('inert')){
      nav.setAttribute('inert','');nav.setAttribute('data-pinkie-drawer-inert','1');
    }else if(!hidden&&nav.getAttribute('data-pinkie-drawer-inert')==='1'){
      nav.removeAttribute('data-pinkie-drawer-inert');nav.removeAttribute('inert');
    }
  }
  function ensureDrawerFocusGuard(){
    const shell=document.querySelector('.shell.shell--chat');
    if(shell!==drawerFocusShell){
      drawerFocusObserver?.disconnect();drawerFocusShell=shell;
      if(shell&&typeof MutationObserver==='function'){
        drawerFocusObserver=new MutationObserver(syncDrawerFocusability);
        drawerFocusObserver.observe(shell,{attributes:true,attributeFilter:['class']});
      }
    }
    syncDrawerFocusability();
  }
  function closeNavigationDrawer(restoreFocus=false){
    const host=document.querySelector('openclaw-app-shell');
    const shell=document.querySelector('.shell.shell--nav-drawer-open');
    if(!shell&&!host?.navDrawerOpen)return;
    if(typeof host?.closeNavDrawer==='function'){
      host.closeNavDrawer({restoreFocus:restoreFocus===true});
      return;
    }
    const toggle=shell?.querySelector('.topbar-nav-toggle');
    if(typeof toggle?.click==='function'&&!toggle.disabled)toggle.click();
  }

  if(typeof document.addEventListener==='function'){
    document.addEventListener('pointerdown',event=>{
      const target=event.target;
      if(!target||typeof target.closest!=='function')return;
      const shell=document.querySelector('.shell.shell--nav-drawer-open');
      if(shell&&!target.closest('.shell-nav, .topbar-nav-toggle, .laolao-modal-mask:has(> .pinkie-child-dialog)')){
        // Let the native backdrop click close the drawer and return focus to
        // its opener. Closing on pointerdown would focus the hidden backdrop.
        if(drawerFocusFixAllowed()&&target.closest('.shell-nav-backdrop'))return;
        closeNavigationDrawer();
      }
    },true);
    document.addEventListener('click',event=>{
      const target=event.target;
      if(!target||typeof target.closest!=='function'||!target.closest('.shell-nav a[href*="session="]'))return;
      setTimeout(closeNavigationDrawer,0);
    },true);
    document.addEventListener('keydown',event=>{if(event.key==='Escape'&&!event.target?.closest?.('.pinkie-child-dialog'))closeNavigationDrawer(drawerFocusFixAllowed());},true);
  }
  if(typeof window.addEventListener==='function'){
    window.addEventListener('popstate',closeNavigationDrawer);
    window.addEventListener('popstate',ensureDrawerFocusGuard);
    window.addEventListener('pageshow',closeNavigationDrawer);
    window.addEventListener('pageshow',ensureDrawerFocusGuard);
    window.addEventListener('resize',closeNavigationDrawer,{passive:true});
    window.addEventListener('resize',ensureDrawerFocusGuard,{passive:true});
    window.addEventListener('pinkie:app-foreground',closeNavigationDrawer,{passive:true});
  }

  async function patchSession(key,changes){
    const mode=modeForSession(key);if(mode!==stateMode)throw new Error('请回到该会话所属模式再操作');
    const result=await gwRequest('sessions.patch',{key,agentId:MODE_AGENT[mode],...changes});
    window.PinkieSessionList?.invalidate();sessionIndex=null;schedule();return result;
  }

  function removeSessionFromLocalState(key){
    state.pins=state.pins.filter(item=>item!==key);
    for(const name of Object.keys(state.projects))state.projects[name]=(state.projects[name]||[]).filter(item=>item!==key);
    save();
  }

  async function followAfterSessionLeaves(key,projectName){
    if(pageSessionKey()!==key)return;
    const project=projectName===undefined?projectOf(key):projectName;
    try{
      await createProjectSession(project&&state.projectFolders[project]?project:null);
    }catch(error){
      toast('记录已处理，但新会话创建失败：'+(error?.message||'请手动点新会话'));
    }
  }

  function archiveChildChoice(count){
    return new Promise(resolve=>{
      const mask=document.createElement('div');mask.className='laolao-modal-mask';
      const dialog=document.createElement('div');dialog.className='laolao-modal pinkie-archive-children';
      dialog.setAttribute('role','dialog');dialog.setAttribute('aria-modal','true');dialog.setAttribute('aria-label',`还有 ${count} 个子会话在跑`);
      const title=document.createElement('h3');title.className='laolao-modal__title';title.textContent=`还有 ${count} 个子会话在跑`;
      const note=document.createElement('p');note.className='laolao-modal__body';note.textContent='这些子会话可能仍在运行或等待启动。';
      const actions=document.createElement('div');actions.className='pinkie-archive-children__actions';
      const stop=document.createElement('button');stop.type='button';stop.className='laolao-modal__btn';stop.textContent='一起停掉并归档';stop.setAttribute('aria-label',stop.textContent);
      const parent=document.createElement('button');parent.type='button';parent.className='laolao-modal__btn';parent.textContent='让它们跑完再说（只归档父会话）';parent.setAttribute('aria-label',parent.textContent);
      const cancel=document.createElement('button');cancel.type='button';cancel.className='laolao-modal__btn';cancel.textContent='取消';cancel.setAttribute('aria-label','取消归档');
      const finish=value=>{mask.remove();resolve(value);};stop.onclick=()=>finish('stop');parent.onclick=()=>finish('parent');cancel.onclick=()=>finish('cancel');
      mask.onpointerdown=event=>{if(event.target===mask)finish('cancel');};
      dialog.onkeydown=event=>{if(event.key==='Escape'){event.preventDefault();event.stopPropagation();finish('cancel');}};
      actions.append(stop,parent,cancel);dialog.append(title,note,actions);mask.append(dialog);document.body.append(mask);parent.focus();
    });
  }
  async function archiveSession(key,{undo=false}={}){
    const agentId=MODE_AGENT[modeForSession(key)];
    const lineage=await gwRequest('pinkie.session.lineage',{agentId});
    if(!lineage || lineage.ok===false)throw new Error(lineage?.error||'暂时无法确认子会话状态，请稍后再试');
    const running=Math.max(0,Number(lineage.states?.[key]?.runningChildren)||0);
    const choice=running?await archiveChildChoice(running):'parent';
    if(choice==='cancel')return false;
    if(choice==='stop'){
      if(modeForSession(key)!==stateMode)throw new Error('请回到该会话所属模式再操作');
      const result=await gwRequest('pinkie.session.archive.stopChildren',{key},45000);
      if(result?.ok!==true)throw new Error(result?.error||'暂时无法停止子会话并归档');
      window.PinkieSessionList?.invalidate();sessionIndex=null;schedule();
    }else await patchSession(key,{archived:true});
    await followAfterSessionLeaves(key);
    if(undo)showArchiveUndo(key);else toast('已归档；记录、项目绑定和文件都保留');
    return true;
  }

  function showArchiveUndo(key) {
    document.querySelector('.pinkie-archive-undo')?.remove();
    const bar=document.createElement('div');bar.className='pinkie-archive-undo';bar.setAttribute('role','status');
    const text=document.createElement('span');text.textContent='已归档';
    const undo=document.createElement('button');undo.type='button';undo.textContent='撤销';undo.setAttribute('aria-label','撤销归档');
    undo.onclick=async()=>{undo.disabled=true;try{await patchSession(key,{archived:false});bar.remove();toast('已撤销归档');}catch(error){undo.disabled=false;toast(error.message);}};
    bar.append(text,undo);document.body.append(bar);setTimeout(()=>bar.remove(),5000);const shell=document.documentElement.dataset.laolaoMode!=='metre'&&document.querySelector('.agent-chat__composer-shell')?.getBoundingClientRect();if(shell?.height)bar.style.bottom=Math.max(32,Math.round(innerHeight-shell.top+8))+'px';
  }
  async function archiveWithUndo(key){try{await archiveSession(key,{undo:true});}catch(error){toast(error.message);}}

  async function restoreSession(key){
    await patchSession(key,{archived:false});
    toast('会话已恢复，原记录和项目绑定都保留');
  }

  async function deleteSession(key){
    const mode=modeForSession(key);
    if(mode!==stateMode)throw new Error('请回到该会话所属模式再删除');
    const project=projectOf(key);
    await gwRequest('sessions.delete',{key,agentId:MODE_AGENT[mode],deleteTranscript:true});
    removeSessionFromLocalState(key);
    window.PinkieSessionList?.invalidate();sessionIndex=null;schedule();
    await followAfterSessionLeaves(key,project);
    toast('会话和聊天记录已删除');
  }

  function askDeleteSession(key,title){
    closeMenu();
    showModal({
      title:'删除会话',
      body:`确定删除「${title}」吗？聊天记录会一起删除，项目文件夹里的真实文件不会被动。此操作不可撤销。`,
      dangerText:'确认删除',
      busyText:'删除中…',
      onConfirm:()=>deleteSession(key),
    });
  }

  // Metre「派发的会话」：子会话住在别的模式里。归档/删除只动那一条会话本身，
  // 不碰当前模式的本地分组状态，所以不用先切过去。
  function dispatchedAgent(key){return MODE_AGENT[modeForSession(key)]||String(key).split(':')[1];}
  function dispatchedChanged(){window.PinkieSessionList?.invalidate();sessionIndex=null;schedule();}
  async function archiveDispatched(keys){
    let done=0;const failed=[];
    for(const key of keys){
      try{await gwRequest('sessions.patch',{key,agentId:dispatchedAgent(key),archived:true});done++;}
      catch(error){failed.push(error?.message||'未知错误');}
    }
    dispatchedChanged();
    if(failed.length)toast(`已归档 ${done} 个，${failed.length} 个没成功：${failed[0]}`);
    else toast(done>1?`已归档 ${done} 个派发的会话；记录保留，可在各自模式的「归档」里找回`:'已归档；记录保留，可在原模式的「归档」里找回');
  }
  function dispatchedMenu(anchor,key,title,{open,live=false}={}){
    openMenu(anchor,menu=>{
      menuItem(menu,ICONS.external,'去所在模式打开',()=>{closeMenu();open?.();});
      menuItem(menu,ICONS.archive,'归档（保留记录）',()=>{
        closeMenu();
        if(live){toast('它还在运行，先打开它停掉再归档');return;}
        void archiveDispatched([key]);
      });
      const divider=document.createElement('div');divider.className='laolao-menu__divider';menu.appendChild(divider);
      const remove=menuItem(menu,ICONS.trash,'删除会话和记录…',()=>{
        closeMenu();
        if(live){toast('它还在运行，先打开它停掉再删除');return;}
        showModal({
          title:'删除会话',
          body:`确定删除「${title}」吗？聊天记录会一起删除，项目文件夹里的真实文件不会被动。此操作不可撤销。`,
          dangerText:'确认删除',busyText:'删除中…',
          onConfirm:async()=>{
            await gwRequest('sessions.delete',{key,agentId:dispatchedAgent(key),deleteTranscript:true});
            dispatchedChanged();toast('会话和聊天记录已删除');
          },
        });
      });
      remove.classList.add('laolao-menu__item--danger');
    });
  }
  function dispatchedGroupMenu(anchor,{idle=[],total=0}={}){
    openMenu(anchor,menu=>{
      const item=menuItem(menu,ICONS.archive,idle.length?`归档全部已结束的（${idle.length}）`:'没有已结束的可归档',()=>{
        closeMenu();
        if(!idle.length)return;
        showModal({
          title:'归档派发的会话',
          body:`把 ${idle.length} 个已经结束的派发会话归档？记录都保留，可在各自模式的「归档」里找回。`+(total>idle.length?`还在运行或等你回复的 ${total-idle.length} 个不动。`:''),
          dangerText:'归档',busyText:'归档中…',
          onConfirm:()=>archiveDispatched(idle),
        });
      });
      if(!idle.length)item.disabled=true;
    });
  }
  async function archiveMany(keys) {
    const done=[];
    for(const key of keys) {
      try { if(await archiveSession(key))done.push(key); }
      catch(error) { toast('部分会话未归档：'+(error.message||'请重试')); }
    }
    return done;
  }
  function askDeleteSelected(keys,onDone) {
    if(!keys.length)return;
    showModal({title:`删除 ${keys.length} 个会话`,body:`确定删除所选的 ${keys.length} 个会话和聊天记录吗？项目文件夹里的真实文件不会被动。此操作不可撤销。`,
      dangerText:'确认删除',busyText:'删除中…',onConfirm:async()=>{
        const done=[];let failed=0;
        for(const key of keys){try{await deleteSession(key);done.push(key);}catch{failed++;}}
        onDone(done);toast(`已删除 ${done.length} 个会话${failed?`，${failed} 个未能删除`:''}`);
      }});
  }
  function openChildSessionDialog(parentKey,parentTitle,{forkAt='',fromMessage=false,returnFocus}={}) {
    const href=location.href,mask=document.createElement('div');mask.className='laolao-modal-mask';
    const form=document.createElement('form');form.className='laolao-modal pinkie-child-dialog';
    form.setAttribute('role','dialog');form.setAttribute('aria-modal','true');form.setAttribute('aria-label','开子会话');
    const heading=document.createElement('h3'),description=document.createElement('p');heading.className='laolao-modal__title';heading.textContent='开子会话';description.className='laolao-modal__body';description.textContent='来自：'+parentTitle;
    const taskLabel=document.createElement('label'),task=document.createElement('textarea');taskLabel.textContent='要它做什么';
    task.rows=5;task.maxLength=4000;task.required=true;task.setAttribute('aria-label','要子会话做什么');taskLabel.append(task);
    const nameLabel=document.createElement('label'),name=document.createElement('input');nameLabel.textContent='名字（选填）';name.maxLength=120;name.setAttribute('aria-label','子会话名字');nameLabel.append(name);
    const choices=document.createElement('fieldset');const legend=document.createElement('legend');legend.textContent='带哪些记录';choices.append(legend);
    function radio(value,text,checked){
      const label=document.createElement('label');const input=document.createElement('input');input.type='radio';input.name='context';input.value=value;input.checked=checked;input.disabled=fromMessage;input.setAttribute('aria-label',text);
      label.append(input,document.createTextNode(text));choices.append(label);
    }
    radio('fork','带上这里的记录',true);radio('fresh','只带这句话',false);
    if(fromMessage){const note=document.createElement('p');note.className='laolao-modal__body';note.textContent=forkAt?'会带上到这条消息为止的记录。':'暂时无法定位这条消息，会带上整段记录。';choices.append(note);}
    const error=document.createElement('p');error.className='laolao-modal__error';error.setAttribute('role','status');error.hidden=true;
    const actions=document.createElement('div');actions.className='laolao-modal__buttons';
    const cancel=document.createElement('button');cancel.type='button';cancel.className='laolao-modal__btn';cancel.textContent='取消';cancel.setAttribute('aria-label','取消开子会话');
    const start=document.createElement('button');start.type='submit';start.className='laolao-modal__btn pinkie-child-dialog__start';start.textContent='开始';start.setAttribute('aria-label','开始子会话');
    actions.append(cancel,start);form.append(heading,description,taskLabel,nameLabel,choices,error,actions);mask.append(form);document.body.append(mask);
    const close=(restore=false)=>{
      const owned=form.contains(document.activeElement);mask.remove();
      if(!restore||!owned||href!==location.href||!returnFocus?.isConnected||returnFocus.closest('[inert]'))return;
      if(!returnFocus.getClientRects().length)returnFocus.closest('.session-row-host')?.querySelector('a.sidebar-recent-session__link')?.focus({preventScroll:true});
      if(returnFocus.getClientRects().length)returnFocus.focus({preventScroll:true});
    };
    cancel.onclick=()=>close(true);mask.onpointerdown=event=>{if(event.target===mask)close(true);};
    form.onkeydown=event=>{if(event.key==='Escape'&&!event.isComposing&&event.keyCode!==229){event.preventDefault();event.stopPropagation();close(true);}};
    form.onsubmit=async event=>{
      event.preventDefault();const prompt=task.value;if(!prompt.trim()){task.focus();return;}
      const payload={parentKey,prompt,context:fromMessage?'fork':form.elements.context.value};
      if(name.value.trim())payload.title=name.value.trim();if(fromMessage&&forkAt)payload.forkAt=forkAt;
      start.disabled=true;error.hidden=true;
      try{
        const result=await gwRequest('pinkie.session.start.user',payload,45000);
        if(result?.ok===false)throw new Error(result.error||'子会话没有开成');
        if(!result?.key)throw new Error('没有取得子会话');
        close();window.PinkieSessionList?.invalidate();navigateSession(result.key);
      }catch(failure){error.textContent=failure?.message||'子会话没有开成，请再试一次';error.hidden=false;start.disabled=false;}
    };
    task.focus();
  }
  function sessionMenu(anchor,key,title,archived=false,{detachable=false,children=0,isChild=false}={}){
    const exportItem=menu=>{if(window.PinkieSessionTools?.openExport)menuItem(menu,ICONS.external,'导出…',()=>{closeMenu();window.PinkieSessionTools.openExport(key,title);});};
    if(window.PinkieSessionTools?.isTemp?.(key)){
      openMenu(anchor,menu=>{
        exportItem(menu);
        const divider=document.createElement('div');divider.className='laolao-menu__divider';menu.appendChild(divider);
        const end=menuItem(menu,ICONS.trash,'结束并删除临时会话',()=>{closeMenu();createProjectSession(null,{plain:true});});
        end.classList.add('laolao-menu__item--danger');
      });
      return;
    }
    openMenu(anchor,menu=>{
      if(archived){
        menuItem(menu,ICONS.restore,'恢复会话',async()=>{closeMenu();try{await restoreSession(key);}catch(error){toast(error.message);}});
        const divider=document.createElement('div');divider.className='laolao-menu__divider';menu.appendChild(divider);
        const remove=menuItem(menu,ICONS.trash,'永久删除…',()=>askDeleteSession(key,title));
        remove.classList.add('laolao-menu__item--danger');
        return;
      }
      if(!isChild&&!/:subagent:/i.test(key))menuItem(menu,ICONS.plus,'开子会话…',()=>{closeMenu();openChildSessionDialog(key,title,{returnFocus:anchor});});
      menuItem(menu,ICONS.plus,'重命名会话…',()=>showNameInput(menu,{value:title,placeholder:'会话名称，回车保存',onSubmit:async name=>{
        try {
          await gwRequest('pinkie.session.rename', {key, title: name});
          window.PinkieSessionList?.invalidate();
          sessionIndex = null;
          schedule();
          toast('会话名称已保存');
        } catch (error) {
          toast(/label already in use/i.test(error.message) ? '已有同名会话，请换一个名称' : error.message);
        }
      }}));
      if (detachable) menuItem(menu, ICONS.folder, '移到顶层', async () => {
        closeMenu();
        try {
          await gwRequest('pinkie.session.detach', {key});
          window.PinkieSessionList?.invalidate();
        } catch (error) { toast(error.message); }
      });
      if (children) menuItem(menu, ICONS.folder, '查看子会话', () => {
        closeMenu();
        window.PinkieSessionList?.viewChildren(key);
      });
      menuItem(menu,ICONS.pin,state.pins.includes(key)?'取消置顶':'置顶会话',()=>{closeMenu();togglePin(key);});
      menuItem(menu,ICONS.folder,'归入项目…',()=>openProjectMenu(anchor,key));
      menuItem(menu,ICONS.archive,'归档会话（保留记录）',async()=>{closeMenu();try{await archiveSession(key);}catch(error){toast(error.message);}});
      exportItem(menu);
      const divider=document.createElement('div');divider.className='laolao-menu__divider';menu.appendChild(divider);
      const remove=menuItem(menu,ICONS.trash,'删除会话和记录…',()=>askDeleteSession(key,title));
      remove.classList.add('laolao-menu__item--danger');
    }, !archived && anchor.matches?.('.pinkie-chat-session-menu'));
  }

  /* ---------- 4. 分组 UI ---------- */
  // Native and synthetic session rows must take the same route. In particular,
  // a second click on the active row is a repair request, not a no-op.
  document.addEventListener('click',event=>{
    const link=event.target?.closest?.('a.sidebar-recent-session__link');
    if(!link)return;
    if(event.target?.closest?.('[data-pinkie-rename]'))return;
    const key=new URL(link.href,window.location.href).searchParams.get('session');
    if(!key||modeForSession(key)!==stateMode)return;
    if(link.closest('#laolao-session-manager')&&window.PinkieSessionList?.handleLinkClick(key,event)){
      event.preventDefault();event.stopImmediatePropagation();return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    navigateSession(key);
  },true);
  // When already inside a folder project, the familiar New chat button should
  // create another conversation in that project, not silently leave it.
  document.addEventListener('click',event=>{
    if(!event.target?.closest?.('.sidebar-new-session'))return;
    const name=projectOf(pageSessionKey());
    event.preventDefault();event.stopImmediatePropagation();createProjectSession(name&&state.projectFolders[name]?name:null);
  },true);
  function isNewSessionShortcut(event){
    if(event.defaultPrevented || event.repeat || event.altKey || event.shiftKey || !(event.metaKey||event.ctrlKey) || String(event.key||'').toLowerCase()!=='n')return false;
    return !event.target?.closest?.('.monaco-editor,.monaco-diff-editor,.cm-editor,.pk-wb,.pk-wb-host,[data-workbench-editor]');
  }
  document.addEventListener('keydown',event=>{
    if(!isNewSessionShortcut(event))return;
    event.preventDefault();
    const name=projectOf(pageSessionKey());
    void createProjectSession(name&&state.projectFolders[name]?name:null);
  },true);
  function makeGroup(id, labelText, actions) {
    const group = document.createElement("div");
    group.className = "laolao-group";
    group.dataset.laolaoGroup = id;

    const head = document.createElement("div");
    head.className = "laolao-group__head";

    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "laolao-group__toggle";
    toggle.innerHTML = ICONS.chevron;
    toggle.title = "折叠 / 展开";
    toggle.addEventListener("click", (e) => {
      e.stopPropagation();
      state.collapsed[id] = !state.collapsed[id];
      save();
      syncGroupCollapse(group, id);
    });

    const label = document.createElement("span");
    label.className = "laolao-group__label";
    label.textContent = labelText;

    const count = document.createElement("span");
    count.className = "laolao-group__count";

    head.append(toggle, label, count);
    for (const act of actions || []) head.appendChild(act);

    const list = document.createElement("div");
    list.className = "laolao-group__list";

    group.append(head, list);
    syncGroupCollapse(group, id);
    return group;
  }

  function syncGroupCollapse(group, id) {
    const collapsed = !!state.collapsed[id];
    group.classList.toggle("laolao-group--collapsed", collapsed);
    const list = group.querySelector(":scope > .laolao-group__list");
    if (list) list.classList.toggle("laolao-group__list--collapsed", collapsed);
  }

  function makeIconBtn(icon, title, onClick, extraClass) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "laolao-group__action" + (extraClass ? " " + extraClass : "");
    btn.innerHTML = icon;
    btn.title = title;
    btn.setAttribute("aria-label", title);
    btn.addEventListener("click", (e) => { e.stopPropagation(); onClick(e); });
    return btn;
  }

  /* ---------- 5. 一键清理 ---------- */
  /* ---------- 5. 会话索引（为掉出最近列表的置顶/项目会话合成行） ---------- */
  let sessionIndex = null; // Map<key, {name, updatedAt}>
  let sessionIndexLoading = false;

  function ensureSessionIndex() {
    if (sessionIndex || sessionIndexLoading) return;
    sessionIndexLoading = true;
    gwRequest("sessions.list", { limit: 1000 })
      .then((payload) => {
        const map = new Map();
        for (const s of extractSessions(payload)) {
          map.set(s.key, { name: s.name, updatedAt: s.updatedAt });
        }
        sessionIndex = map;
        // 刷新已存在的合成行（名称可能还是占位符）
        for (const row of document.querySelectorAll("[data-laolao-synthetic]")) {
          const key = row.dataset.sessionKey;
          const info = map.get(key);
          if (!info) continue;
          const nameSpan = row.querySelector(".sidebar-recent-session__name");
          const link = row.querySelector("a.sidebar-recent-session__link");
          if (nameSpan && info.name) nameSpan.textContent = info.name;
          if (link && info.name) link.title = info.name;
        }
      })
      .catch(() => {})
      .finally(() => {
        sessionIndexLoading = false;
        schedule();
      });
  }

  function makeSyntheticRow(key) {
    const info = sessionIndex && sessionIndex.get(key);
    const name = (info && info.name) || "新会话";
    const row = document.createElement("div");
    row.className = "sidebar-recent-session session-row-host";
    row.dataset.sessionKey = key;
    row.dataset.laolaoSynthetic = "1";
    const link = document.createElement("a");
    link.className = "sidebar-recent-session__link";
    link.href = "/chat?session=" + encodeURIComponent(key);
    link.title = name;
    const nameSpan = document.createElement("span");
    nameSpan.className = "sidebar-recent-session__name hover-marquee";
    nameSpan.textContent = name;
    link.appendChild(nameSpan);
    const aside = document.createElement("span");
    aside.className = "sidebar-recent-session__aside session-row-aside";
    row.append(link, aside);
    return row;
  }

  function extractSessions(payload) {
    const arr = Array.isArray(payload)
      ? payload
      : payload && (payload.sessions || payload.items || payload.results) || [];
    return arr
      .map((it) => {
        const key = it && (it.key || it.sessionKey || it.id || it.session);
        const parsed = typeof key === "string" ? key.match(/^agent:([^:]+):/) : null;
        return {
          key,
          agentId: (it && it.agentId) || (parsed && parsed[1]) || undefined,
          sessionId: it && it.sessionId,
          label: it && it.label,
          name: it && (it.displayName || it.title || it.label || it.name),
          updatedAt: it && (it.updatedAt || it.lastActivityAt || it.createdAt),
        };
      })
      .filter((s) => typeof s.key === "string" && s.key && !s.key.includes(":subagent:"));
  }

  async function cleanupSessions() {
    const currentKey = pageSessionKey();
    const agentId = currentModeAgent();
    const keep = new Set([currentKey, ...state.pins]);
    for (const keys of Object.values(state.projects)) {
      for (const k of keys || []) keep.add(k);
    }

    const payload = await gwRequest("sessions.list", { limit: 1000 });
    const all = extractSessions(payload);
    const targets = all.filter((s) => s.agentId === agentId && !keep.has(s.key));
    if (targets.length === 0) {
      toast("没有需要清理的会话");
      return;
    }

    let deleted = 0, failed = 0;
    for (const s of targets) {
      try {
        await gwRequest("sessions.delete", {
          key: s.key,
          ...(s.agentId ? { agentId: s.agentId } : {}),
          deleteTranscript: true,
        });
        deleted++;
      } catch { failed++; }
    }
    toast(`清理完成：删除 ${deleted} 个会话${failed ? `，${failed} 个失败` : ""}（当前、置顶、项目内会话已保留）`);
  }

  function askCleanup() {
    showModal({
      title: "一键清理会话记录",
      body: "只清理当前模式中未整理的会话及聊天记录；其他三个模式不会受影响。当前打开、置顶和项目内会话都会保留。此操作不可撤销，确定继续吗？",
      dangerText: "确认清理",
      busyText: "清理中…",
      onConfirm: cleanupSessions,
    });
  }

  async function deleteAllSessions() {
    const agentId = currentModeAgent();
    const currentKey = pageSessionKey();
    const currentProject = projectOf(currentKey);
    const [active, archivedRows] = await Promise.all([
      gwRequest('sessions.list', {agentId, archived:false, limit:1000}),
      gwRequest('sessions.list', {agentId, archived:true, limit:1000}),
    ]);
    const all = new Map();
    for (const item of [...extractSessions(active), ...extractSessions(archivedRows)]) {
      if (item.agentId === agentId && item.key !== `agent:${agentId}:main`) all.set(item.key, item);
    }
    const targets = [...all.values()];
    if (!targets.length) {
      toast('当前模式没有可删除的普通会话');
      return;
    }
    const deleted = [];
    let failed = 0;
    for (let offset = 0; offset < targets.length; offset += 5) {
      const results = await Promise.all(targets.slice(offset, offset + 5).map(async (item) => {
        try {
          await gwRequest('sessions.delete', {key:item.key, agentId, deleteTranscript:true}, 30000);
          return item.key;
        } catch { failed += 1; return ''; }
      }));
      deleted.push(...results.filter(Boolean));
    }
    for (const key of deleted) removeSessionFromLocalState(key);
    window.PinkieSessionList?.invalidate();
    sessionIndex = null;
    schedule();
    if (deleted.includes(currentKey)) {
      await createProjectSession(currentProject && state.projectFolders[currentProject] ? currentProject : null);
    }
    toast(`已删除 ${deleted.length} 个会话和记录${failed ? `，${failed} 个未能删除` : ''}`);
  }

  function askDeleteAllSessions() {
    showModal({
      title:'删除当前模式全部会话',
      body:'普通会话和聊天记录会一次删除；其他模式、主会话以及项目文件夹里的真实文件不会被动。此操作不可撤销。',
      dangerText:'全部删除',
      busyText:'正在批量删除…',
      onConfirm:deleteAllSessions,
    });
  }

  function openSessionManagement(anchor) {
    openMenu(anchor, menu => {
      const cleanup = menuItem(menu, ICONS.trash, '一键清理会话记录…', () => { closeMenu(); askCleanup(); });
      const remove = menuItem(menu, ICONS.trash, '删除当前模式全部会话…', () => { closeMenu(); askDeleteAllSessions(); });
      cleanup.classList.add('laolao-menu__item--danger');
      remove.classList.add('laolao-menu__item--danger');
    });
  }

  function openRecentMenu(anchor, openArchive, runningArchived=0) {
    openMenu(anchor, menu => {
      menuItem(menu, ICONS.archive, '已归档的会话'+(runningArchived?` · ${runningArchived} 个运行中`:''), () => { closeMenu(); openArchive(); });
      menuItem(menu, ICONS.more, '会话管理', () => { closeMenu(); openSessionManagement(anchor); });
      menuItem(menu, ICONS.folder, '打开文件夹建项目…', () => { closeMenu(); void addFolderProject(null, {bindCurrent: false}); });
    }, true);
  }

  /* ---------- 6. 行内按钮与项目菜单 ---------- */
  function keyOfRow(row) {
    const link = row.querySelector("a.sidebar-recent-session__link");
    if (!link) return null;
    try {
      return new URL(link.href, location.href).searchParams.get("session");
    } catch { return null; }
  }

  function openProjectMenu(anchor, key) {
    openMenu(anchor, (menu) => {
      const current = projectOf(key);
      const names = Object.keys(state.projects);
      for (const name of names) {
        menuItem(menu, ICONS.folder, name === current ? `${name}（当前）` : name, () => {
          if(name!==current)assignToProject(key,name);
          closeMenu();
        });
      }
      if (names.length) {
        const div = document.createElement("div");
        div.className = "laolao-menu__divider";
        menu.appendChild(div);
      }
      menuItem(menu, ICONS.plus, "添加文件夹项目…", async () => {
        const ownerMode=stateMode;
        closeMenu();
        const name=await addFolderProject();
        if(name&&stateMode===ownerMode)await assignToProject(key,name);
      });
    });
  }

  function openBulkProjectMenu(anchor,keys,onDone) {
    openMenu(anchor,menu=>{
      const names=Object.keys(state.projects);
      for(const name of names)menuItem(menu,ICONS.folder,name,async()=>{
        closeMenu();const done=[];
        for(const key of keys)if(await assignToProject(key,name))done.push(key);
        onDone(done);
      });
      menuItem(menu,ICONS.plus,'打开文件夹建项目…',async()=>{
        closeMenu();const name=await addFolderProject();if(!name)return;
        const done=[];for(const key of keys)if(await assignToProject(key,name))done.push(key);
        onDone(done);
      });
    });
  }

  async function assignToProject(key, name) {
    if (modeForSession(key) !== stateMode) {
      toast("这个会话属于其他模式，不能放进当前项目");
      return false;
    }
    const ownerMode=stateMode,ownerState=state;
    try {
      const current=await gwRequest('pinkie.project.bind',{key,path:null});
      if(current.binding&&(!name||ownerState.projectFolders[name]!==current.binding.root))throw new Error('这个会话已有固定项目。请在目标项目中新建会话。');
      if(name){if(!ownerState.projectFolders[name])throw new Error('请先给这个分组选择文件夹');await gwRequest('pinkie.project.bind',{key,path:ownerState.projectFolders[name],name});}
      if(stateMode!==ownerMode){toast('模式已切换，请回原模式重新操作');return false;}
    } catch(error){toast(error.message);return false;}
    for (const keys of Object.values(state.projects)) {
      const i = keys.indexOf(key);
      if (i >= 0) keys.splice(i, 1);
    }
    if (name) {
      if (!state.projects[name]) state.projects[name] = [];
      state.projects[name].push(key);
      toast(`已归入「${name}」`);
    } else {
      toast("已移出项目");
    }
    // Empty folder projects remain available for their next conversation.
    save();
    schedule();
    return true;
  }

  async function togglePin(key) {
    if (modeForSession(key) !== stateMode) return;
    const ownerMode=stateMode,ownerState=state;
    const pinned=!ownerState.pins.includes(key);
    try{await patchSession(key,{pinned});}catch(error){toast('置顶未保存：'+error.message);return;}
    if(stateMode!==ownerMode){const i=ownerState.pins.indexOf(key);if(pinned&&i<0)ownerState.pins.push(key);else if(!pinned&&i>=0)ownerState.pins.splice(i,1);writeModeState(ownerMode,ownerState);return;}
    const i = state.pins.indexOf(key);
    if (i >= 0) { state.pins.splice(i, 1); toast("已取消置顶"); }
    else { state.pins.push(key); toast("已置顶"); }
    save();
    schedule();
  }

  function decorateRow(row) {
    if (row.dataset.laolaoDecorated) return;
    row.dataset.laolaoDecorated = "1";
    const key = keyOfRow(row);
    if (!key) return;

    const actions = document.createElement("span");
    actions.className = "laolao-row-actions";

    const pinBtn = document.createElement("button");
    pinBtn.type = "button";
    pinBtn.className = "laolao-row-btn";
    pinBtn.innerHTML = ICONS.pin;
    pinBtn.title = "置顶";
    pinBtn.addEventListener("click", (e) => {
      e.preventDefault(); e.stopPropagation();
      togglePin(key);
    });

    const folderBtn = document.createElement("button");
    folderBtn.type = "button";
    folderBtn.className = "laolao-row-btn";
    folderBtn.innerHTML = ICONS.folder;
    folderBtn.title = "归入项目";
    folderBtn.addEventListener("click", (e) => {
      e.preventDefault(); e.stopPropagation();
      openProjectMenu(folderBtn, key);
    });

    actions.append(pinBtn, folderBtn);
    const aside = row.querySelector(".session-row-aside");
    if (aside) aside.prepend(actions);
    else row.appendChild(actions);
  }

  /* ---------- 7. 布局应用 ---------- */
  let applying = false;
  let timer = null;

  function ensureUI(section) {
    const recent = section.querySelector(".sidebar-recent-sessions");
    if (!recent) return null;

    let pins = section.querySelector('[data-laolao-group="__pins"]');
    if (!pins) {
      pins = makeGroup("__pins", "置顶");
      section.insertBefore(pins, recent);
    }

    let projWrap = section.querySelector("#laolao-projects");
    if (!projWrap) {
      projWrap = document.createElement("div");
      projWrap.id = "laolao-projects";
      projWrap.className = "laolao-group";

      const head = document.createElement("div");
      head.className = "laolao-group__head";
      const toggle = document.createElement("button");
      toggle.type = "button";
      toggle.className = "laolao-group__toggle";
      toggle.innerHTML = ICONS.chevron;
      toggle.title = "折叠 / 展开";
      toggle.setAttribute("aria-label", "折叠或展开项目");
      toggle.addEventListener("click", () => {
        state.collapsed["__projects"] = !state.collapsed["__projects"];
        save();
        syncGroupCollapse(projWrap, "__projects");
      });
      const label = document.createElement("span");
      label.className = "laolao-group__label";
      label.textContent = "项目";
      const addBtn = makeIconBtn(ICONS.plus, "新建项目", () => {
        openMenu(addBtn, (menu) => {
          menuItem(menu, ICONS.folder, "选择文件夹作为项目…", async () => {
            closeMenu();
            await addFolderProject();
          });
          menuItem(menu, ICONS.plus, "仅创建会话分组…", () => {
            showNameInput(menu, {
              onSubmit: (name) => {
                if (state.projects[name]) return toast(`已经有一个「${name}」了`);
                state.projects[name] = [];
                save();
                schedule();
                toast(`已创建会话分组「${name}」`);
              },
            });
          });
        });
      });
      head.append(toggle, label, addBtn);

      const list = document.createElement("div");
      list.className = "laolao-group__list";
      list.id = "laolao-projects-list";

      projWrap.append(head, list);
      syncGroupCollapse(projWrap, "__projects");
      section.insertBefore(projWrap, recent);
    }

    // 最近：改名 + 清理按钮（幂等）
    const labelText = recent.querySelector(".sidebar-recent-sessions__label-text");
    if (labelText && ["会话", "Sessions", "Recent"].includes(labelText.textContent.trim())) {
      labelText.textContent = "最近";
    }
    const head = recent.querySelector(".sidebar-recent-sessions__head");
    if (head) {
      let cleanBtn = head.querySelector(".laolao-cleanup-btn");
      if (!cleanBtn) {
        cleanBtn = makeIconBtn(ICONS.trash, "一键清理会话记录", (event) => {
          if (drawerFocusFixAllowed()) openSessionManagement(event.currentTarget); else askCleanup();
        }, "laolao-cleanup-btn");
        head.appendChild(cleanBtn);
      }
      const managed = drawerFocusFixAllowed(), label = managed ? '更多会话管理' : '一键清理会话记录';
      if (cleanBtn.dataset.polishManaged !== String(managed)) {
        cleanBtn.dataset.polishManaged = String(managed); cleanBtn.innerHTML = managed ? ICONS.more : ICONS.trash;
        cleanBtn.title = label; cleanBtn.setAttribute('aria-label', label);
      }
    }
    return { pins, projWrap, recent };
  }

  function applyLayout(section, ui) {
    const pinsList = ui.pins.querySelector(":scope > .laolao-group__list");
    const projListWrap = ui.projWrap.querySelector("#laolao-projects-list");
    const recentList = ui.recent.querySelector(".sidebar-recent-sessions__list");
    if (!pinsList || !projListWrap || !recentList) return;

    // 同步项目组（增删）
    const names = Object.keys(state.projects);
    for (const groupEl of [...projListWrap.querySelectorAll("[data-laolao-group]")]) {
      const name = groupEl.dataset.laolaoGroup.replace(/^proj:/, "");
      if (!names.includes(name)) groupEl.remove();
    }
    const projGroups = {};
    for (const name of names) {
      const id = "proj:" + name;
      let g = projListWrap.querySelector(`[data-laolao-group="${CSS.escape(id)}"]`);
      if (!g) {
        g = makeGroup(id, name, [
          makeIconBtn(ICONS.plus, "在此项目中新建会话", () => createProjectSession(name)),
          makeIconBtn(ICONS.folder, "管理项目文件夹", (event) => openProjectSettings(event.currentTarget, name)),
        ]);
        g.classList.add("laolao-project");
        projListWrap.appendChild(g);
      }
      const projectPath = state.projectFolders[name] || "";
      const projectLabel = g.querySelector(":scope > .laolao-group__head .laolao-group__label");
      if (projectLabel) {
        projectLabel.title = projectPath || "仅会话分组";
        projectLabel.classList.toggle("laolao-group__label--folder", Boolean(projectPath));
      }
      let pathLabel = g.querySelector(":scope > .laolao-project__path");
      if (projectPath && !pathLabel) {
        pathLabel = document.createElement("div");
        pathLabel.className = "laolao-project__path";
        g.insertBefore(pathLabel, g.querySelector(":scope > .laolao-group__list"));
      }
      if (pathLabel) {
        if (projectPath) {
          pathLabel.textContent = projectPath.replace(/^\/Users\/[^/]+/, "~");
          pathLabel.title = projectPath;
        } else {
          pathLabel.remove();
        }
      }
      projGroups[name] = g;
    }

    // 归置会话行：先按 key 去重（应用重渲染 recentList 时会生成新节点，
    // 已移走的旧节点会残留成重复项；保留仍在 recentList 里的新节点）
    const rows = [...section.querySelectorAll(".sidebar-recent-session.session-row-host")];
    const byKey = new Map();
    for (const row of rows) {
      const key = keyOfRow(row);
      if (!key) continue;
      const existing = byKey.get(key);
      if (!existing) {
        byKey.set(key, row);
        continue;
      }
      const existingFresh = existing.parentElement === recentList;
      const currentFresh = row.parentElement === recentList;
      if (currentFresh && !existingFresh) {
        byKey.set(key, row);
        existing.remove();
      } else {
        row.remove();
      }
    }

    for (const [key, row] of byKey) {
      decorateRow(row);
      const pinned = state.pins.includes(key);
      const proj = projectOf(key);

      const actions = row.querySelector(".laolao-row-actions");
      if (actions) {
        actions.classList.toggle("laolao-row-actions--pinned", pinned);
        const pinBtn = actions.querySelector(".laolao-row-btn");
        if (pinBtn) pinBtn.classList.toggle("laolao-active", pinned);
      }

      const currentKey = pageSessionKey();
      row.classList.toggle("sidebar-recent-session--active", key === currentKey);

      let target = recentList;
      if (pinned) target = pinsList;
      else if (proj && projGroups[proj]) {
        target = projGroups[proj].querySelector(":scope > .laolao-group__list");
      } else if (row.dataset.laolaoSynthetic) {
        // 合成行不再属于任何分组 → 移除（若它仍是最近会话，应用会自己渲染真行）
        target = null;
      }
      if (target === null) row.remove();
      else if (row.parentElement !== target) target.appendChild(row);
    }

    // 为掉出最近列表的置顶/项目会话合成行
    const realKeys = new Set();
    for (const [key, row] of byKey) {
      if (!row.dataset.laolaoSynthetic && row.isConnected) realKeys.add(key);
    }
    const missing = [];
    for (const k of state.pins) if (!realKeys.has(k)) missing.push(k);
    for (const keys of Object.values(state.projects)) {
      for (const k of keys || []) if (!realKeys.has(k)) missing.push(k);
    }
    if (missing.length) {
      ensureSessionIndex();
      for (const key of missing) {
        const exists = section.querySelector(
          `[data-laolao-synthetic][data-session-key="${CSS.escape(key)}"]`
        );
        if (exists) continue;
        const pinned = state.pins.includes(key);
        const proj = projectOf(key);
        const row = makeSyntheticRow(key);
        decorateRow(row);
        const target = pinned
          ? pinsList
          : proj && projGroups[proj]
            ? projGroups[proj].querySelector(":scope > .laolao-group__list")
            : null;
        if (target) target.appendChild(row);
      }
    }

    // 计数与可见性
    const pinsCount = pinsList.childElementCount;
    ui.pins.style.display = pinsCount ? "" : "none";
    const pinsCountEl = ui.pins.querySelector(".laolao-group__count");
    if (pinsCountEl) pinsCountEl.textContent = pinsCount ? String(pinsCount) : "";
    for (const [name, g] of Object.entries(projGroups)) {
      const list = g.querySelector(":scope > .laolao-group__list");
      const stored = (state.projects[name] || []).length;
      const countEl = g.querySelector(".laolao-group__count");
      if (countEl) countEl.textContent = stored ? String(stored) : "";
      if (!list) continue;
      const hasRows = !!list.querySelector(".sidebar-recent-session");
      const empty = list.querySelector(".laolao-group__empty");
      if (!hasRows && !empty) {
        const emptyEl = document.createElement("div");
        emptyEl.className = "laolao-group__empty";
        emptyEl.textContent = "暂无会话";
        list.appendChild(emptyEl);
      } else if (hasRows && empty) {
        empty.remove();
      }
    }
  }

  function syncSidebarThemeButton() {
    const night = Boolean(window.__pinkieNight?.on);
    const label = night ? '切换到浅色模式' : '切换到深色模式';
    const icon = night ? '☀' : '☾';
    for (const button of document.querySelectorAll('.laolao-sidebar-theme-toggle, #pinkie-night-rail-entry')) {
      const name = night ? 'sun' : 'moon', art = window.PinkieIcons?.markup(name);
      if (art) { if (button.dataset.pinkieIcon !== name) { button.innerHTML = art; button.dataset.pinkieIcon = name; } }
      else if (button.textContent !== icon) button.textContent = icon;
      button.setAttribute('aria-label', label); button.setAttribute('aria-pressed', String(night));
      if ('pinkieTooltip' in button.dataset) { button.dataset.pinkieTooltip = label; button.removeAttribute('title'); }
      else button.setAttribute('title', label);
      if (sidebarTooltip && sidebarTooltipAnchor === button) sidebarTooltip.textContent = label;
    }
  }
  // 右侧快捷栏也放一个昼夜开关：紧跟在左栏开关后面，常用的放手边。
  function ensureRailThemeButton() {
    const rail = document.querySelector('.chat-workbench .chat-workspace-rail, .chat-workspace-rail');
    let button = document.querySelector('#pinkie-night-rail-entry');
    if (!rail || !drawerFocusFixAllowed()) { button?.remove(); return; }
    if (button?.parentElement === rail) return;
    button?.remove();
    button = document.createElement('button'); button.type = 'button'; button.id = 'pinkie-night-rail-entry'; button.className = 'pinkie-rail-quick';
    button.addEventListener('click', () => window.__pinkieNight?.toggle(button));
    if (window.Pinkie?.domWatch?.placeInRail) window.Pinkie.domWatch.placeInRail(rail, button); else rail.insertBefore(button, rail.querySelector('#pinkie-laser-rail-entry, #laolao-browser-workspace-entry, #pinkie-party-entry') || null);
    syncSidebarThemeButton();
  }

  function ensureSidebarThemeButton() {
    const footer = document.querySelector('.sidebar-shell__footer');
    const host = footer?.querySelector('.sidebar-footer-actions') || footer?.querySelector('.sidebar-footer-bar');
    if (!host) return;
    let button = host.querySelector('.laolao-sidebar-theme-toggle');
    if (!drawerFocusFixAllowed()) { button?.remove(); return; }
    if (!button) {
      button = document.createElement('button'); button.type = 'button'; button.className = 'sidebar-brand__icon sidebar-footer-icon laolao-sidebar-theme-toggle';
      button.addEventListener('click', () => window.__pinkieNight?.toggle(button));
      host.insertBefore(button, host.querySelector('.laolao-footer-more'));
    }
    syncSidebarThemeButton();
  }

  function connectionState(connected,latency){
    return !connected?'offline':Number.isFinite(latency)&&latency>800?'slow':'online';
  }
  function paletteProjectMatch(query){return /项目|文件夹|project|folder/i.test(String(query||''));}
  function ensurePaletteCommands(){
    const palette=document.querySelector('openclaw-command-palette');
    if(!palette)return;
    if(!palette.__pinkieScopedSearch){
      palette.__pinkieScopedSearch=true;
      palette.searchSessions=async function(query){
        const requestId=++this.sessionSearchId,mode=stateMode,agentId=currentModeAgent();
        let items=[];
        try{
          const result=await gwRequest('pinkie.session.search',{agentId,mode,query,includeArchived:false,limit:10});
          if(result?.ok!==false&&Array.isArray(result?.results))items=result.results
            .filter(item=>String(item?.key||'').startsWith('agent:'+agentId+':'))
            .map(item=>({id:'session-'+item.key,label:item.title||'新会话',icon:'messageSquare',category:'chats',action:'session:'+item.key}));
        }catch{}
        if(requestId!==this.sessionSearchId||!this.open||mode!==stateMode)return;
        if(paletteProjectMatch(query))items.push({id:'pinkie-new-project',label:'打开文件夹建项目…',icon:'folder',category:'navigation',action:'nav:pinkie-new-project'});
        this.sessionItems=items;this.activeIndex=0;
      };
    }
    const navigate=palette.onNavigate;
    if(typeof navigate==='function'&&!navigate.__pinkieProjectCommand){
      const wrapped=route=>route==='pinkie-new-project'?void addFolderProject(null,{bindCurrent:false}):navigate(route);
      wrapped.__pinkieProjectCommand=true;palette.onNavigate=wrapped;
    }
  }
  function tooltipPosition(rect,size,viewport){
    const left=Math.max(8,Math.min(rect.left,viewport.width-size.width-8));
    const below=rect.bottom+6;
    const top=Math.max(8,Math.min(below+size.height<=viewport.height-8?below:rect.top-size.height-6,viewport.height-size.height-8));
    return {left,top};
  }
  let sidebarTooltip=null,sidebarTooltipAnchor=null,tooltipSuppressUntil=0,tooltipDismissedAnchor=null;
  function sidebarTextFullyShown(anchor,text){
    const want=String(text).trim();
    if(!want||String(anchor.textContent||'').replace(/\s+/g,' ').trim().indexOf(want)<0)return false;
    const nodes=[anchor,...anchor.querySelectorAll('*')].filter(node=>String(node.textContent||'').includes(want));
    return !nodes.some(node=>node.scrollWidth>node.clientWidth+1||node.scrollHeight>node.clientHeight+1&&getComputedStyle(node).overflowY!=='visible');
  }
  function hideSidebarTooltip(event){if(event&&(event.type==='pointerdown'||event.type==='click')){tooltipDismissedAnchor=event.target?.closest?.('.sidebar [data-pinkie-tooltip], .sidebar [title]')||sidebarTooltipAnchor;tooltipSuppressUntil=Date.now()+400;}sidebarTooltip?.remove();sidebarTooltip=null;sidebarTooltipAnchor=null;}
  function showSidebarTooltip(target,fromFocus){
    const anchor=target?.closest?.('.sidebar [data-pinkie-tooltip], .sidebar [title]');
    if(!anchor)return; if(anchor.getAttribute('aria-expanded')==='true'){hideSidebarTooltip();return;}
    if(Date.now()<tooltipSuppressUntil&&(fromFocus||anchor===tooltipDismissedAnchor))return;
    const rawTitle=anchor.getAttribute('title'),text=rawTitle||anchor.dataset.pinkieTooltip;
    if(!text)return;
    if(rawTitle){anchor.dataset.pinkieTooltip=rawTitle;anchor.removeAttribute('title');}
    if(anchor===sidebarTooltipAnchor){if(sidebarTooltip&&sidebarTooltip.textContent!==text)sidebarTooltip.textContent=text;return;}
    const nativeTip=anchor.closest('openclaw-tooltip');
    if(nativeTip&&String(nativeTip.content||'').trim()){hideSidebarTooltip();return;}
    if(sidebarTextFullyShown(anchor,text)){hideSidebarTooltip();return;}
    if(document.documentElement.getAttribute('data-laolao-mode')==='metre'&&(window.__pinkieMetreShowsText?.(anchor)??sidebarTextFullyShown(anchor,text))){hideSidebarTooltip();return;}
    hideSidebarTooltip();sidebarTooltipAnchor=anchor;
    const tip=document.createElement('div');tip.className='pinkie-sidebar-tooltip';tip.setAttribute('role','tooltip');tip.textContent=text;
    document.body.append(tip);sidebarTooltip=tip;
    const pos=tooltipPosition(anchor.getBoundingClientRect(),tip.getBoundingClientRect(),{width:window.innerWidth,height:window.innerHeight});
    tip.style.left=pos.left+'px';tip.style.top=pos.top+'px';
  }
  document.addEventListener('pointerover',event=>showSidebarTooltip(event.target,false));
  document.addEventListener('focusin',event=>showSidebarTooltip(event.target,true));
  document.addEventListener('pointerout',event=>{if(tooltipDismissedAnchor&&!tooltipDismissedAnchor.contains(event.relatedTarget))tooltipDismissedAnchor=null;if(sidebarTooltipAnchor&&!sidebarTooltipAnchor.contains(event.relatedTarget))hideSidebarTooltip();});
  document.addEventListener('focusout',event=>{if(sidebarTooltipAnchor&&!sidebarTooltipAnchor.contains(event.relatedTarget))hideSidebarTooltip();});
  window.addEventListener('resize',hideSidebarTooltip,{passive:true}); window.addEventListener('blur',hideSidebarTooltip); window.addEventListener('popstate',hideSidebarTooltip); window.addEventListener('laolao:modechange',hideSidebarTooltip);
  document.addEventListener('scroll',hideSidebarTooltip,true); document.addEventListener('pointerdown',hideSidebarTooltip,true); document.addEventListener('click',hideSidebarTooltip,true);
  function ensureConnectionStatus() {
    const footer=document.querySelector('.sidebar-footer-bar');
    const dot=footer?.querySelector('.sidebar-status__dot');
    if(!footer||!dot)return;
    let status=footer.querySelector('.pinkie-connection-status');
    if(!status){
      status=document.createElement('button');status.type='button';status.className='pinkie-connection-status';
      const marker=document.createElement('span');marker.className='pinkie-connection-status__dot';marker.setAttribute('aria-hidden','true');
      const label=document.createElement('span');label.className='pinkie-connection-status__label';
      const arrow=document.createElement('span');arrow.textContent='▾';arrow.setAttribute('aria-hidden','true');
      status.append(marker,label,arrow);
      status.onclick=event=>openMenu(event.currentTarget,menu=>{
        const link=window.__laolaoUsage?.link;
        const shell=document.querySelector('openclaw-app-shell');
        const version=shell?.context?.config?.current?.serverVersion||shell?.context?.gateway?.snapshot?.hello?.server?.version||'暂不可用';
        const cost=document.querySelector('.laolao-usage__chip--cost .laolao-usage__value')?.textContent||'—';
        for(const text of [`链路延迟：${Number.isFinite(link?.latency)?link.latency+' ms':'暂不可用'}`,`版本：${version}`,`累计估算：${cost}`]){
          const row=document.createElement('div');row.className='pinkie-connection-detail';row.textContent=text;menu.append(row);
        }
        menuItem(menu,ICONS.external,'检查更新',()=>{closeMenu();if(!window.__pinkieUpdateDialog?.open())toast('请到设置中的「关于与更新」检查更新');});
      });
      footer.prepend(status);
    }
    const state=connectionState(dot.classList.contains('sidebar-connection-status--online'),window.__laolaoUsage?.link?.latency);
    const label={online:document.documentElement.getAttribute('data-laolao-mode')==='metre'?'在线':'碧琪在线',slow:'连接较慢',offline:'连接断开'}[state];
    if(status.dataset.state!==state)status.dataset.state=state;
    if(status.getAttribute('aria-label')!==label+'，查看连接详情')status.setAttribute('aria-label',label+'，查看连接详情');
    const text=status.querySelector('.pinkie-connection-status__label');if(text.textContent!==label)text.textContent=label;
  }

  window.addEventListener('pinkie:night', syncSidebarThemeButton);
  // 原生快捷栏在折叠/展开时会整块重画，慢轮询把开关补回去（幂等）。
  if (typeof setInterval === 'function') window.Pinkie?.domWatch?.poll(ensureRailThemeButton, 1500);

  function run() {
    ensureDrawerFocusGuard();
    ensureSidebarThemeButton();
    ensureRailThemeButton();
    ensureConnectionStatus();
    ensurePaletteCommands();
    if (applying) return;
    const section = document.querySelector("section.sidebar-sessions");
    if (!section) return;
    applying = true;
    try {
      syncModeState();
      if(window.PinkieSessionList){
        window.PinkieSessionList.render(section,{mode:stateMode,agentId:currentModeAgent(),state,currentKey:pageSessionKey(),
          gwRequest,navigateSession,createProjectSession,addFolderProject,openProjectSettings,revealProject:revealNativeFolder,sessionMenu,togglePin,patchSession,askDeleteAllSessions,openSessionManagement,openRecentMenu,archiveMany,dispatchedMenu,dispatchedGroupMenu,openBulkProjectMenu,askDeleteSelected,assignToProject,archiveWithUndo,toast,
          toggleGroup:id=>{state.collapsed[id]=!state.collapsed[id];save();schedule();}});
        refreshScopeLabel();return;
      }
      const ui = ensureUI(section);
      if (ui) {
        applyLayout(section, ui);
        applyModeFilter(section);
        refreshScopeLabel();
      }
    } finally {
      applying = false;
    }
  }

  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(run, 80);
  }

  const observer = window.Pinkie?.domWatch?.createObserver(schedule);
  observer?.watch(document.documentElement, {childList: true});

  // 模式切换是 SPA 路由变化（URL 变了但未必触发列表重渲染）：单独盯 URL
  let lastHref = location.href;
  window.Pinkie?.domWatch?.poll(() => {
    if (location.href !== lastHref) { lastHref = location.href; hideSidebarTooltip(); schedule(); }
  }, 500);
  window.addEventListener("popstate", schedule);
  window.addEventListener("laolao:modechange", schedule);

  // pinkie_sessions 的 create 在后端建好会话、绑好文件夹后，记一笔「放进哪个项目」；侧栏的项目分组存在这边，
  // 这里把它挂进同名（或同文件夹）的项目，没有就新建一个，然后告诉后端放好了。
  let adopting = null;
  function adoptPlacements() {
    if (adopting) return adopting;
    const ownerMode = stateMode, ownerState = state, agentId = currentModeAgent();
    adopting = (async () => {
      const {placements = {}} = await gwRequest('pinkie.session.manage.placements', {agentId}, 15000);
      const keys = Object.keys(placements);
      if (!keys.length) return;
      const sameFolder = (a, b) => String(a || '').replace(/[\\/]+$/, '').toLowerCase() === String(b || '').replace(/[\\/]+$/, '').toLowerCase();
      for (const key of keys) {
        const {project, folder} = placements[key] || {};
        if (!folder || Object.values(ownerState.projects).some(list => Array.isArray(list) && list.includes(key))) continue;
        let name = Object.keys(ownerState.projectFolders).find(each => sameFolder(ownerState.projectFolders[each], folder));
        if (!name) {
          const base = String(project || folder.split(/[\\/]/).filter(Boolean).pop() || '项目').slice(0, 80);
          name = base;
          for (let n = 2; ownerState.projectFolders[name] || ownerState.projects[name]?.length; n++) name = base + '（' + n + '）';
          ownerState.projectFolders[name] = folder;
        }
        if (!ownerState.projects[name]) ownerState.projects[name] = [];
        ownerState.projects[name].push(key);
      }
      writeModeState(ownerMode, ownerState);
      await gwRequest('pinkie.session.manage.placed', {keys}, 15000).catch(() => {});
      sessionIndex = null;
      window.PinkieSessionList?.invalidate?.();
      schedule();
    })().catch(() => {}).finally(() => { adopting = null; });
    return adopting;
  }
  window.addEventListener('laolao:sessions-changed', () => { void adoptPlacements(); });
  window.addEventListener('pinkie:sidebar-gateway-ready', () => { void adoptPlacements(); });
  window.addEventListener('laolao:modechange', () => { void adoptPlacements(); });

  /* 调试句柄（只读排查用） */
  window.__laolaoSidebar = {
    gwRequest,
    navigateSession,
    sessionMenu,
    openChildSessionDialog,
    createSession: (options = {}) => createProjectSession(null, {...options, plain: true}),
    askDeleteAllSessions,
    adoptPlacements,
    toast,
    openMenu,
    closeMenu,
    menuItem,
    icons: ICONS,
    get mode() { return stateMode; },
    get state() { return state; },
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", schedule);
  } else {
    schedule();
  }
})();
