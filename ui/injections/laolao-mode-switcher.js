(() => {
  "use strict";
  const motion = window.PinkieMotion;
  const asset = (p) => (window.__pinkieAsset ? window.__pinkieAsset(p) : p);
  const storageKey = "laolao:active-mode";
  const lastSessionStorageKey = (modeId) => `laolao:last-session:${modeId}`;
  const skipEntrySplashKey = "laolao:skip-entry-splash";
  const skipEntrySplashParam = "laolao-switch";
  const modeHandoffKey = "laolao:mode-handoff";
  const modes = [
    {
      id: "chat",
      label: "唠嗑模式",
      asset: asset("/laolao-mode-chat.svg"),
      avatar: asset("/laolao-mode-chat-hd.png"),
      avatarSmall: asset("/laolao-mode-chat-sm.png"),
      transition: asset("/laolao-mode-transition-chat.png"),
      phrases: [
        "稍等，碧琪把聊天气球牵过来啦…",
        "杯子蛋糕摆好，马上陪你唠个痛快！",
        "耳朵竖起来——碧琪来听你说啦！",
      ],
      readyPhrase: "唠嗑时间到！",
      sessionKey: "agent:main:main",
    },
    {
      id: "project",
      label: "项目模式",
      asset: asset("/laolao-mode-project.svg"),
      avatar: asset("/laolao-mode-project-hd.png"),
      avatarSmall: asset("/laolao-mode-project-sm.png"),
      transition: asset("/laolao-mode-transition-project.png"),
      phrases: [
        "稍等，碧琪正在把项目档案摊开…",
        "目标、文件和下一步都在排队报到啦！",
        "铅笔夹好，碧琪再核对一遍现场…",
      ],
      readyPhrase: "项目工作台就位！",
      sessionKey: "agent:project:main",
    },
    {
      id: "thinking",
      label: "想法模式",
      asset: asset("/laolao-mode-thinking.svg"),
      avatar: asset("/laolao-mode-thinking-hd.png"),
      avatarSmall: asset("/laolao-mode-thinking-sm.png"),
      transition: asset("/laolao-mode-transition-thinking.png"),
      phrases: [
        "稍等，碧琪在把点子排成彩带…",
        "卷卷鬃毛转一圈，好主意正在冒泡！",
        "先把最亮的那颗想法星星捞出来…",
      ],
      readyPhrase: "想法抓住啦！",
      sessionKey: "agent:thinking:main",
    },
    {
      id: "learning",
      label: "学习模式",
      asset: asset("/laolao-mode-learning.svg"),
      avatar: asset("/laolao-mode-learning-hd.png"),
      avatarSmall: asset("/laolao-mode-learning-sm.png"),
      transition: asset("/laolao-mode-transition-learning.png"),
      phrases: [
        "稍等，碧琪把学习桌和笔记本摆好啦…",
        "先找到最关键的那个概念，再把它弄懂弄会！",
        "小实验准备好了，学会以后马上用起来…",
      ],
      readyPhrase: "学习小屋就位！",
      sessionKey: "agent:learning:main",
    },
    {
      id: "unrestricted",
      label: "无限制模式",
      asset: asset("/laolao-mode-unrestricted.svg"),
      avatar: asset("/laolao-mode-unrestricted-hd.png"),
      avatarSmall: asset("/laolao-mode-unrestricted-sm.png"),
      transition: asset("/laolao-mode-transition-unrestricted.png"),
      phrases: [
        "彩虹力量开始升温啦…",
        "星星和纸屑让一让，想象力要冲出去啦！",
        "最后一条彩带系好——马上自由开跑！",
      ],
      readyPhrase: "彩虹力量全开！",
      sessionKey: "agent:unrestricted:main",
    },
    {
      // Metre is not a Pinkie room: the word "Metre" and the pixel cat's head
      // (ui/assets/laolao-mode-metre.svg, drawn from the approved frames by
      // tools/metre/cat-head-svg.cjs), no transition scene, no portrait burst,
      // nothing preloaded for it. Its skin is laolao-metre-skin.css.
      id: "metre",
      label: "Metre",
      alt: "Metre",
      address: "",
      plain: true,
      avatar: asset("/laolao-mode-metre.svg"),
      avatarSmall: asset("/laolao-mode-metre.svg"),
      // 用户 11-14：「meter不需要像碧琪一样的头像当入口用一个按键就行」。Metre 的入口（侧栏顶上的按钮和
      // 模式菜单里的那一项）只有字，不放头像；avatar 留着给开场和经典外壳用。
      plain: true,
      phrases: ["切换到 Metre"],
      readyPhrase: "Metre",
      sessionKey: "agent:metre:main",
    },
  ];

  let menu = null;
  let trigger = null;
  let dockTrigger = null;
  let menuAnchor = null;
  let switching = false, metreExit = null;   // metreExit：Metre 离场后垫在碧琪转场下面的那张谱纸
  let modeTransitionTargetId = null;
  const menuBoundTriggers = new WeakSet();
  let deferredModeChangeId = null;
  let preloading = false;
  let pendingModePortraitFx = null;
  const modeSignatureCleanup = new WeakMap();
  const modeSignatureAnimation = Object.freeze({
    chat: "laolao-mode-fx-chat-bounce",
    project: "laolao-mode-fx-project-peek",
    thinking: "laolao-mode-fx-thinking-tilt",
    learning: "laolao-mode-fx-learning-rise",
    unrestricted: "laolao-mode-fx-unrestricted-steps",
  });
  // A few native routes set the root data attribute before this injection has
  // a chance to paint. Track our own last presented mode so a genuine switch
  // cannot be mistaken for an ordinary repaint.
  let presentedModeId = null;

  // CSS derives the visible durations from the shared motion tokens. These
  // timers only retire one-shot classes/nodes after their last frame.
  const MODE_MENU_FX_ENTRY_LIFETIME = 900;
  const MODE_MENU_FX_ACTION_LIFETIME = 1100;
  const MODE_MENU_FX_BURST_LIFETIME = 760;
  const MODE_MENU_FX_SWAP_LIFETIME = 620;

  // macOS uses WKScriptMessageHandler. Older Windows bridges may omit the dock
  // handler from window.webkit but still expose pywebview's dock API.
  // Adapt both to the same postMessage shape so the entry appears on both.
  const dockBridge = () => {
    const native = window.webkit?.messageHandlers?.laolaoWorkspaceDock;
    if (native?.postMessage) return native;
    const api = window.pywebview?.api;
    if (api && typeof api.open_workspace_dock === "function") {
      return {
        postMessage(payload) {
          const action = payload?.action;
          if (action === "close") return api.close_workspace_dock?.();
          if (action === "open") {
            return api.open_workspace_dock({ mode: payload?.mode, sessionKey: payload?.sessionKey });
          }
          return undefined;
        },
      };
    }
    return null;
  };

  const hasWorkspaceDock = () => Boolean(dockBridge());

  const isDockedWorkspace = () =>
    document.documentElement.getAttribute("data-laolao-workspace-dock") === "1";

  const hasPrimaryWorkspaceSplit = () =>
    document.documentElement.getAttribute("data-laolao-workspace-split") === "1";

  // A small, fixed particle field gives the empty-chat identity a one-shot
  // materialisation effect without a continuous drawing loop. Every dot animates
  // only on mount or mode entry, then becomes fully inert.
  const WELCOME_PARTICLES = [
    [-112, -34, 2, 0], [-99, 18, 3, 55], [-88, -4, 2, 110],
    [-76, 42, 2, 25], [-68, -52, 3, 145], [-56, 28, 2, 75],
    [-48, -18, 3, 180], [-37, 51, 2, 120], [-29, -42, 2, 210],
    [-20, 17, 3, 155], [-12, -7, 2, 245], [-5, 39, 2, 195],
    [7, -38, 2, 220], [15, 8, 3, 135], [24, 45, 2, 185],
    [34, -17, 2, 90], [43, 30, 3, 235], [54, -48, 2, 40],
    [63, 12, 2, 165], [74, 43, 3, 100], [83, -26, 2, 205],
    [94, 4, 3, 65], [104, 32, 2, 150], [115, -14, 2, 15],
  ];

  const syncMinimalWelcome = (mode, replay = false) => {
    document.querySelectorAll(".agent-chat__welcome").forEach((welcome) => {
      welcome.setAttribute("data-laolao-minimal-welcome", "1");
      let particles = welcome.querySelector(".laolao-welcome-particles");
      const created = !particles;
      if (!particles) {
        particles = document.createElement("span");
        particles.className = "laolao-welcome-particles";
        particles.setAttribute("aria-hidden", "true");
        for (const [x, y, size, delay] of WELCOME_PARTICLES) {
          const dot = document.createElement("i");
          dot.style.setProperty("--particle-x", `${x}px`);
          dot.style.setProperty("--particle-y", `${y}px`);
          dot.style.setProperty("--particle-size", `${size}px`);
          dot.style.setProperty("--particle-delay", `${delay}ms`);
          particles.append(dot);
        }
        welcome.append(particles);
      }
      const changed = welcome.getAttribute("data-laolao-welcome-mode") !== mode.id;
      if (created || changed || replay) {
        welcome.setAttribute("data-laolao-welcome-mode", mode.id);
        if (replay) welcome.classList.remove("laolao-welcome--materializing");
        window.requestAnimationFrame(() => {
          if (welcome.getAttribute("data-laolao-welcome-mode") !== mode.id) return;
          welcome.classList.add("laolao-welcome--materializing");
          window.setTimeout(() => {
            if (welcome.getAttribute("data-laolao-welcome-mode") === mode.id) {
              welcome.classList.remove("laolao-welcome--materializing");
            }
          }, 1100);
        });
      }
    });
  };

  const currentSessionKey = () => {
    const routed = new URLSearchParams(window.location.search).get("session") || "";
    if (routed) return routed;
    const activeRow = document.querySelector(".sidebar-recent-session--active[data-session-key]");
    if (activeRow?.dataset.sessionKey) return activeRow.dataset.sessionKey;
    return document.querySelector("openclaw-app-shell")?.context?.gateway?.snapshot?.sessionKey || "";
  };

  const metreRoleChild = (key) => /^agent:roles:pinkie-child:[^:\s]+$/.test(String(key || ""));
  const modeFromSession = () => {
    const session = currentSessionKey();
    if (session.startsWith("agent:project:")) return "project";
    if (session.startsWith("agent:thinking:")) return "thinking";
    if (session.startsWith("agent:learning:")) return "learning";
    if (session.startsWith("agent:unrestricted:")) return "unrestricted";
    if (session.startsWith("agent:metre:") || metreRoleChild(session)) return "metre";
    if (session.startsWith("agent:main:")) return "chat";
    return null;
  };

  const activeMode = () => modeFromSession() || localStorage.getItem(storageKey) || "chat";
  const modeById = (id) => modes.find((mode) => mode.id === id) || modes[0];
  const modeFxReduced = () => Boolean(
    motion?.reduced?.() || window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches
  );
  const modeIdForSession = (key) => {
    if (String(key).startsWith("agent:project:")) return "project";
    if (String(key).startsWith("agent:thinking:")) return "thinking";
    if (String(key).startsWith("agent:learning:")) return "learning";
    if (String(key).startsWith("agent:unrestricted:")) return "unrestricted";
    if (String(key).startsWith("agent:metre:") || metreRoleChild(key)) return "metre";
    if (String(key).startsWith("agent:main:")) return "chat";
    return null;
  };
  const agentIdForMode = (modeId) => modeId === "chat" ? "main" : modeId;
  const rememberSession = (key) => {
    const modeId = modeIdForSession(key);
    if (!modeId || String(key).includes(":subagent:") || metreRoleChild(key)) return;
    try { const name = lastSessionStorageKey(modeId), value = String(key); if (localStorage.getItem(name) !== value) localStorage.setItem(name, value); } catch {}
  };
  const storedSession = (mode) => {
    try {
      const key = localStorage.getItem(lastSessionStorageKey(mode.id)) || "";
      return modeIdForSession(key) === mode.id ? key : mode.sessionKey;
    } catch {
      return mode.sessionKey;
    }
  };
  const resolveTargetSession = async (mode, requestedKey) => {
    const preferred = requestedKey || storedSession(mode);
    const rpc = window.__laolaoSidebar?.gwRequest;
    if (typeof rpc !== "function") return preferred;
    try {
      const result = await rpc("sessions.list", {
        agentId: agentIdForMode(mode.id), archived: false, limit: 1000,
      }, 8_000);
      const sessions = Array.isArray(result?.sessions) ? result.sessions : [];
      const usable = sessions.filter((item) => item?.key && !item.key.includes(":subagent:") && item.archived !== true);
      if (usable.some((item) => item.key === preferred)) return preferred;
      // An explicitly clicked session may be older than the capped list. Resolve the
      // exact key rather than opening an unrelated conversation in that mode.
      if (requestedKey) {
        const [resolved, metadata] = await Promise.all([
          rpc('sessions.resolve', {key: requestedKey, allowMissing: true}, 8_000),
          rpc('pinkie.session.title.metadata', {keys: [requestedKey]}, 8_000),
        ]);
        return resolved?.key === requestedKey && metadata?.rows?.[requestedKey]?.archived !== true ? requestedKey : null;
      }
      if (usable.some((item) => item.key === mode.sessionKey)) return mode.sessionKey;
      return usable[0]?.key || mode.sessionKey;
    } catch {
      // A transient list failure must not turn a mode switch into a reconnect
      // loop. The last known exact session is safer than rebuilding the page.
      return preferred;
    }
  };

  // The native startup movie sits above the mounted chat. Replay the short
  // materialisation only after that cover is actually gone, so the user sees it.
  window.addEventListener("laolao:splash-cleared", () => {
    syncMinimalWelcome(modeById(activeMode()), true);
  });

  const syncModePresentation = (mode) => {
    const deferPresentation = modeTransitionTargetId === mode.id;
    const previousMode = presentedModeId ?? document.documentElement.getAttribute("data-laolao-mode");
    if (previousMode !== mode.id) {
      // The root attribute changes before the router finishes. Keep the old
      // portrait until the new chat is ready, then consume this token exactly
      // once. A normal observer repaint cannot create a second swap.
      if (previousMode && !modeFxReduced()) {
        pendingModePortraitFx = {
          from: previousMode,
          to: mode.id,
          armed: !switching,
        };
      }
      if (deferPresentation) {
        deferredModeChangeId = mode.id;
        document.documentElement.setAttribute("data-laolao-mode-pending", mode.id);
      } else {
        document.documentElement.setAttribute("data-laolao-mode", mode.id);
        document.documentElement.removeAttribute("data-laolao-mode-pending");
        window.dispatchEvent(new CustomEvent("laolao:modechange", { detail: { mode: mode.id } }));
      }
    }
    presentedModeId = mode.id;
    if (deferPresentation) {
      document.documentElement.setAttribute("data-laolao-mode-pending", mode.id);
      return;
    }
    if (document.documentElement.getAttribute("data-laolao-mode") !== mode.id) {
      document.documentElement.setAttribute("data-laolao-mode", mode.id);
    }
    document.documentElement.removeAttribute("data-laolao-mode-pending");
    if (deferredModeChangeId === mode.id) {
      deferredModeChangeId = null;
      window.dispatchEvent(new CustomEvent("laolao:modechange", { detail: { mode: mode.id } }));
    }

    document.querySelectorAll(".dashboard-header__breadcrumb-link").forEach((element) => {
      if (element.getAttribute("data-laolao-mode-label") !== mode.label) {
        element.setAttribute("data-laolao-mode-label", mode.label);
      }
      if (element.getAttribute("aria-label") !== mode.label) {
        element.setAttribute("aria-label", mode.label);
      }
    });

    document.querySelectorAll([
      "img.chat-avatar.assistant",
      ".agent-chat__welcome > img",
      ".agent-chat__welcome img[alt='碧琪']",
      ".agent-chat__welcome img[alt='助手']",
    ].join(", ")).forEach((avatar) => {
      // The avatar beside a message is 24 to 30 px: it gets the face-sized picture, not the
      // 1254 px scene squeezed fifty times. The welcome picture is large and keeps the full one.
      const src = avatar.classList.contains("chat-avatar") ? mode.avatarSmall : mode.avatar;
      if (avatar.getAttribute("src") !== src) {
        avatar.setAttribute("src", src);
      }
      if (avatar.getAttribute("data-laolao-mode-avatar") !== mode.id) {
        avatar.setAttribute("data-laolao-mode-avatar", mode.id);
      }
      const alt = mode.alt || `碧琪·${mode.label}`;
      if (avatar.getAttribute("alt") !== alt) {
        avatar.setAttribute("alt", alt);
      }
    });

    syncMinimalWelcome(mode);

    document.querySelectorAll(".laolao-classic-breadcrumb__mode").forEach((label) => {
      if (label.textContent !== mode.label) label.textContent = mode.label;
    });
  };

  let classicModeMenu = false;
  const closeMenu = (restoreFocus = false) => {
    window.removeEventListener("keydown", onModeMenuKey, true);
    const anchor = menuAnchor;
    menu?.remove();
    menu = menuAnchor = null; classicModeMenu = false;
    anchor?.setAttribute("aria-expanded", "false");
    if (restoreFocus && anchor?.isConnected) anchor.focus({preventScroll: true});
  };

  const preloadTransitions = async () => {
    if (preloading || document.documentElement.getAttribute('data-laolao-mode') === 'metre'
      || document.documentElement.hasAttribute('data-laolao-splash-metre')) return;
    preloading = true;
    // Windows WebView2: skip eager 5-mode GPU + 6MB PNG warm-up (~200MB); hover/click loads on demand.
    if (typeof window.chrome?.webview !== "undefined" || typeof window.webkit?.messageHandlers !== "undefined" || document.documentElement.dataset?.pinkiePlatform === "windows" || document.documentElement.dataset?.pinkiePlatform === "macos") return;
    const decorated = modes.filter((mode) => !mode.plain);
    decorated.forEach((mode) => window.PinkieModeTransitionFx?.warm?.(mode.id));
    await Promise.all(decorated.map(mode => motion.preload(mode.transition)));
    await Promise.all(decorated.map(mode => motion.modeAssets(mode.id)));
  };

  const playModeTransition = async (mode) => {
    if (mode.plain) {
      // Metre's own cover (laolao-metre-transition.js): a pixel count-in, no scene art. It declines under reduced motion; then
      // there is no cover and the route changes in place. The fx-shaped stub lets finishModeTransition wait without drawing.
      let own = null;
      try { own = window.PinkieMetreTransition?.play?.() || null; } catch {}
      if (own) {
        try {
          await own.ready;
          await own.covered;
          return {overlay: own.overlay, fx: own, assets: Promise.resolve()};
        } catch {
          own.abort?.();
        }
      }
      const overlay = document.createElement("section");
      const fx = {waiting() {}, abort() {}, finish: async () => {}};
      return {overlay, fx, assets: Promise.resolve()};
    }
    if (activeMode() === "metre") { try { metreExit = window.PinkieMetreTransition?.leave?.(mode.id) || null; } catch { metreExit = null; } }   // Metre → 碧琪：先播 Metre 离场；目标模式原来的转场趁离场备贴图，到 handoff.hold 那一拍才起
    // The FX module deliberately declines when graphics acceleration is unavailable or the
    // system asks for reduced motion. In that case the established transition
    // below remains the complete, accessible fallback.
    let fx = null;
    try {
      // Keep the old path usable even if an optional module is only partly
      // loaded (or its feature probe itself throws on an unusual graphics setup).
      fx = window.PinkieModeTransitionFx?.play?.(mode, {onExit: () => motion.enter(), ...metreExit?.handoff}) || null;
    } catch {}
    if (fx) {
      try {
        await fx.ready;
        // Do not touch the router while a corner can still show the old page.
        await fx.covered;
        return {overlay: fx.overlay, fx, assets: motion.modeAssets(mode.id)};
      } catch {
        fx.abort?.();
      }
    }
    if (metreExit) { try { await metreExit.covered; } catch {} }   // 碧琪的图形转场放不了时：等 Metre 离场收空，再放原来的 overlay
    return new Promise((resolve) => {
    const overlay = document.createElement("section");
    overlay.className = `laolao-mode-transition laolao-mode-transition--${mode.id}`;
    overlay.setAttribute("role", "status");
    overlay.setAttribute("aria-live", "polite");
    overlay.setAttribute("aria-label", `正在切换到${mode.label}`);
    overlay.style.setProperty("--laolao-mode-transition-image", `url("${mode.transition}")`);

    const scene = document.createElement("div");
    scene.className = "laolao-mode-transition__scene";

    const sweep = document.createElement("div");
    sweep.className = "laolao-mode-transition__sweep";

    const content = document.createElement("div");
    content.className = "laolao-mode-transition__content";

    const eyebrow = document.createElement("p");
    eyebrow.className = "laolao-mode-transition__eyebrow";
    eyebrow.textContent = "碧琪的模式切换";

    const title = document.createElement("h2");
    title.className = "laolao-mode-transition__title";
    title.textContent = mode.label;

    const progress = document.createElement("div");
    progress.className = "laolao-mode-transition__progress";
    progress.setAttribute("role", "progressbar");
    progress.setAttribute("aria-valuemin", "0");
    progress.setAttribute("aria-valuemax", "100");
    progress.setAttribute("aria-valuenow", "8");

    const fill = document.createElement("span");
    fill.className = "laolao-mode-transition__fill";

    const message = document.createElement("span");
    message.className = "laolao-mode-transition__message";
    message.textContent = mode.phrases[0];

    const percentage = document.createElement("span");
    percentage.className = "laolao-mode-transition__percentage";
    percentage.textContent = "8%";

    progress.append(fill, message, percentage);
    content.append(eyebrow, title, progress);
    overlay.append(scene, sweep, content);
    document.body.append(overlay);
    motion.progress(fill, percentage, progress, 8);
    const assets = motion.modeAssets(mode.id);
    // Keep the current page visible until the transition artwork is decoded.
    motion.preload(mode.transition).then(() => motion.frames()).then(() => overlay.classList.add("is-visible"));

    let startedAt = performance.now();
    // Assets are already decoded in the background. Show a concise visual
    // handoff, then start the real route instead of waiting on decoration.
    const runDuration = motion.reduced() ? 100 : 420;
    let handedOff = false;
    const handoff = () => {
      if (handedOff) return;
      handedOff = true;
      motion.progress(fill, percentage, progress, 68);
      message.textContent = `模式小屋正在开门，稍等…`;
      resolve({ overlay, progress, fill, message, percentage, assets });
    };

    const tick = () => {
      const elapsed = performance.now() - startedAt;
      const ratio = Math.min(1, elapsed / runDuration);
      const value = Math.min(68, Math.round(8 + ratio * 60));
      const phraseIndex = Math.min(mode.phrases.length - 1, Math.floor(ratio * mode.phrases.length));
      motion.progress(fill, percentage, progress, value);
      motion.text(message, mode.phrases[phraseIndex]);
      if (ratio >= 1) handoff();
      else window.requestAnimationFrame(tick);
    };
    // Start the timeline with the decoded scene, not with the network request.
    motion.preload(mode.transition).then(() => {
      startedAt = performance.now();
      window.requestAnimationFrame(tick);
    });
    });
  };

  const navigateWithinApp = (mode, next) => {
    const shell = document.querySelector("openclaw-app-shell");
    const context = shell?.context;
    if (typeof shell?.navigate === "function") {
      shell.navigate("chat", { search: next.search });
      return "router";
    }
    if (typeof context?.navigate === "function") {
      context.navigate("chat", { search: next.search });
      return "router";
    }

    // The router's history adapter listens for popstate. This keeps the current
    // document, gateway connection and transition layer alive on older builds.
    window.history.pushState({}, "", `${next.pathname}${next.search}${next.hash}`);
    window.dispatchEvent(new PopStateEvent("popstate"));
    return "history";
  };

  const finishModeTransition = (mode, ui) => new Promise((resolve) => {
    const startedAt = performance.now();
    let progressAnimation = null;
    let completed = false;
    let fallbackStarted = false;
    let assetsReady = false;
    ui.assets.then(() => { assetsReady = true; });
    const waitingText = `模式小屋正在开门，稍等…`;
    if (ui.fx) ui.fx.waiting(waitingText);
    else if (!motion.reduced()) {
      progressAnimation = motion.animateProgress(ui.fill, ui.percentage, ui.progress, 68, 96, 28 * 92, "linear");
    }

    const destinationReady = motion.stable(() => {
      const session = currentSessionKey();
      return assetsReady && session === mode.sessionKey && motion.chatReady(mode.id);
    }, 140);

    const complete = async () => {
      if (completed) return;
      completed = true;
      // Paint the destination while the cover is still opaque. Removing the
      // cover first exposed the source mode for a frame in both directions.
      // Metre and Pinkie share no portrait, so the portrait-swap FX would hold the
      // source mode's button (“学习模式” + Pinkie, or the METRE card) in the sidebar
      // while the cover lifts. Into or out of Metre, repaint the button under the
      // cover instead; switches between Pinkie modes keep their swap.
      const involvesMetre = mode.id === "metre" || pendingModePortraitFx?.from === "metre";
      modeTransitionTargetId = null;
      syncModePresentation(mode);
      if (involvesMetre) { pendingModePortraitFx = null; render(); }
      if (!motion.reduced()) await motion.frames();
      if (ui.fx) {
        try {
          await ui.fx.finish();
        } finally {
          switching = false;
          resolve();
        }
        return;
      }
      ui.message.textContent = mode.readyPhrase;
      if (progressAnimation) {
        const visualValue = motion.displayedProgress(ui.fill) ?? 68;
        progressAnimation.cancel();
        progressAnimation = null;
        ui.fill.style.transform = `scaleX(${visualValue / 100})`;
        motion.updateProgress(ui.fill, ui.percentage, ui.progress, visualValue);
      }
      await motion.finishProgress(ui.fill, ui.percentage, ui.progress, 160);
      window.setTimeout(() => {
        motion.enter();
        ui.overlay.classList.add("is-leaving");
        window.setTimeout(() => {
          ui.overlay.remove();
          switching = false;
          resolve();
        }, 240);
      }, motion.reduced() ? 0 : 40);
    };

    const tick = () => {
      if (completed) return;
      const elapsed = performance.now() - startedAt;
      const value = Math.min(96, Math.round(68 + elapsed / 92));
      if (!ui.fx) {
        if (progressAnimation) motion.updateProgress(ui.fill, ui.percentage, ui.progress, value);
        else motion.progress(ui.fill, ui.percentage, ui.progress, value);
        motion.text(ui.message, elapsed < 1200 ? waitingText : mode.phrases.at(-1));
      }

      if (destinationReady(performance.now()) && elapsed >= 120) {
        void complete();
        return;
      }

      // A future upstream build may hide its router internals. Only then fall
      // back to a normal reload instead of leaving the user stuck forever.
      if (!fallbackStarted && elapsed >= 12000) {
        fallbackStarted = true;
        ui.fx?.abort?.();
        sessionStorage.setItem(skipEntrySplashKey, "1");
        sessionStorage.setItem(modeHandoffKey, JSON.stringify({
          mode: mode.id,
          progress: value,
          startedAt: Date.now(),
        }));
        const fallbackUrl = new URL(window.location.href);
        fallbackUrl.searchParams.set("session", mode.sessionKey);
        fallbackUrl.searchParams.set(skipEntrySplashParam, "1");
        window.location.assign(fallbackUrl.href);
        return;
      }
      window.requestAnimationFrame(tick);
    };
    window.requestAnimationFrame(tick);
  });

  // The menu is removed as soon as a real switch starts. Put this short-lived
  // ghost on body first so the selected portrait can grow and burst without
  // delaying either the transition cover or the router handoff.
  const launchSelectionBurst = (sourceOption, mode) => {
    if (modeFxReduced() || mode.plain) return;
    const sourcePortrait = sourceOption?.querySelector(".laolao-mode-button__portrait");
    if (!sourcePortrait) return;
    const bounds = sourcePortrait.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return;

    const burst = document.createElement("span");
    burst.className = "laolao-mode-fx-burst";
    burst.dataset.mode = mode.id;
    burst.setAttribute("aria-hidden", "true");
    burst.style.setProperty("--laolao-mode-fx-x", `${Math.round(bounds.left)}px`);
    burst.style.setProperty("--laolao-mode-fx-y", `${Math.round(bounds.top)}px`);

    const avatar = document.createElement("img");
    avatar.src = mode.avatar;
    avatar.alt = "";
    avatar.draggable = false;
    burst.append(avatar);
    for (let index = 0; index < 5; index += 1) burst.append(document.createElement("i"));
    document.body.append(burst);

    let cleaned = false;
    const clean = () => {
      if (cleaned) return;
      cleaned = true;
      burst.remove();
    };
    burst.addEventListener("animationend", (event) => {
      if (event.target === avatar) clean();
    });
    window.requestAnimationFrame(() => burst.classList.add("is-playing"));
    window.setTimeout(clean, MODE_MENU_FX_BURST_LIFETIME);
  };

  const flushPendingModePortraitFx = (mode) => {
    const pending = pendingModePortraitFx;
    if (!pending || pending.to !== mode.id) return;
    // The router may have rebuilt the sidebar while the cover was playing.
    // Let render() reacquire the current visible trigger instead of animating
    // a stale button reference from the previous chat tree.
    pending.armed = true;
    render();
  };

  const ensureModeUnlocked = async (mode) => {
    if (mode?.id !== "metre" || !window.__pinkieMetreLock?.ensureUnlocked) return true;
    closeMenu();
    try {
      return Boolean(await window.__pinkieMetreLock.ensureUnlocked());
    } catch {
      return false;
    }
  };
  const switchMode = async (mode, sourceOption = null, requestedKey = "") => {
    if (switching) return;
    if (mode.id === activeMode()) {
      closeMenu();
      return;
    }
    if (!(await ensureModeUnlocked(mode))) return;
    switching = true;
    modeTransitionTargetId = mode.id;
    try {
      const exactTarget = requestedKey ? await resolveTargetSession(mode, requestedKey) : null;
      if (requestedKey && !exactTarget) {
        window.__laolaoSidebar?.toast?.("这条会话已归档或不存在");
        window.PinkieSessionList?.invalidate();
        return;
      }
      // Opening a dispatched conversation is a session link, not a mode tour.
      // Route it directly so a slow transition cannot trap a live child behind it.
      if (exactTarget && activeMode() === "metre") {
        rememberSession(currentSessionKey());
        rememberSession(exactTarget);
        localStorage.setItem(storageKey, mode.id);
        const next = new URL(window.location.href);
        next.searchParams.set("session", exactTarget);
        next.searchParams.delete(skipEntrySplashParam);
        next.searchParams.delete("draft");
        const target = {...mode, sessionKey: exactTarget};
        modeTransitionTargetId = null;
        switching = false;
        closeMenu();
        // The sidebar helper deliberately accepts only same-mode keys.
        navigateWithinApp(target, next);
        window.setTimeout(render, 0);
        window.dispatchEvent(new CustomEvent("pinkie:session-selected", {detail: {sessionKey: exactTarget}}));
        return;
      }
      window.dispatchEvent(new CustomEvent("laolao:mode-transition-start", {
        detail: {mode: mode.id, fromSessionKey: currentSessionKey()},
      }));
      launchSelectionBurst(sourceOption, mode);
      closeMenu();
      rememberSession(currentSessionKey());
      // 仍并发发起，但谱纸 release() 只跟转场走——会话解析是可能挂到 8s 的网关请求，拖着它才放手会让 Metre 谱纸盖住后继续吃光点击。
      const targetSessionPromise = exactTarget || resolveTargetSession(mode);
      const transition = await playModeTransition(mode);
      metreExit?.release(); metreExit = null;   // 转场已盖住，立刻拿掉 Metre 谱纸
      const targetSessionKey = await targetSessionPromise;
      const targetMode = {...mode, sessionKey: targetSessionKey};
      localStorage.setItem(storageKey, mode.id);
      sessionStorage.removeItem(skipEntrySplashKey);
      sessionStorage.removeItem(modeHandoffKey);
      const next = new URL(window.location.href);
      next.searchParams.set("session", targetSessionKey);
      next.searchParams.delete(skipEntrySplashParam);
      next.searchParams.delete("draft");
      window.dispatchEvent(new CustomEvent("laolao:mode-session-handoff", {
        detail: {mode: mode.id, sessionKey: targetSessionKey},
      }));
      transition.overlay.dataset.navigation = navigateWithinApp(targetMode, next);
      rememberSession(targetSessionKey);
      document.documentElement.setAttribute("data-laolao-mode-pending", mode.id);
      syncModePresentation(targetMode);
      await finishModeTransition(targetMode, transition);
      if (!modeFxReduced()) await motion.frames();
      modeTransitionTargetId = null;
      syncModePresentation(targetMode);
      window.dispatchEvent(new CustomEvent("laolao:mode-transition-finished", {
        detail: {mode: mode.id, sessionKey: targetSessionKey},
      }));
      window.dispatchEvent(new CustomEvent(
        "pinkie:session-selected", {detail: {sessionKey: targetSessionKey}}
      ));
      render();
      flushPendingModePortraitFx(targetMode);
    } catch (error) {
      console.error("[laolao-mode-switcher] mode switch failed", error);
    } finally {
      // A failed transition must never leave the presentation frozen.
      if (modeTransitionTargetId === mode.id) {
        modeTransitionTargetId = null;
        switching = false;
        document.querySelector(".laolao-mode-transition")?.remove(); metreExit?.release(); metreExit = null;
        render();
      }
    }
  };

  // Keep the surface live: the old SVG banners baked text and an opaque pill
  // into one image. The portrait wrapper is fully ours, so it is safe to give
  // the avatar a halo and small props without touching Lit-managed content.
  const renderModeButton = (button, mode, options = {}) => {
    const {current = false, force = false, animateSwap = false, outgoingMode = null} = options;
    const currentPortrait = button.querySelector(".laolao-mode-button__portrait");
    const isCurrent = mode.plain && !currentPortrait
      ? button.dataset.plainCurrent === "1"
      : currentPortrait?.classList.contains("is-current") || false;
    if (!force && button.dataset.mode === mode.id && button.querySelector(".laolao-mode-button__label") && isCurrent === current) return false;

    const outgoingAvatar = animateSwap && !modeFxReduced()
      ? createPortraitImage(outgoingMode?.avatarSmall) || currentPortrait?.querySelector("img")?.cloneNode(true)
      : null;
    const portrait = createModePortrait(mode, current);
    if (outgoingAvatar) {
      outgoingAvatar.className = "laolao-mode-button__portrait-leaving";
      portrait.append(outgoingAvatar);
      portrait.classList.add("laolao-mode-button__portrait--fx-swap");
      let cleaned = false;
      const cleanSwap = () => {
        if (cleaned) return;
        cleaned = true;
        outgoingAvatar.remove();
        portrait.classList.remove("laolao-mode-button__portrait--fx-swap");
      };
      portrait.addEventListener("animationend", (event) => {
        if (event.target === outgoingAvatar) cleanSwap();
      });
      window.setTimeout(cleanSwap, MODE_MENU_FX_SWAP_LIFETIME);
    }

    button.dataset.mode = mode.id;
    const label = modeButtonSpan("laolao-mode-button__label");
    label.textContent = mode.label;
    const arrow = modeButtonSpan("laolao-mode-button__arrow");
    arrow.setAttribute("aria-hidden", "true");
    if (mode.plain) {
      button.classList.add("laolao-mode-button--plain");
      button.dataset.plainCurrent = current ? "1" : "0";
      button.replaceChildren(label, arrow);
      return true;
    }
    if (button.dataset.plainCurrent !== undefined) {
      button.classList.remove("laolao-mode-button--plain");
      delete button.dataset.plainCurrent;
    }
    button.replaceChildren(portrait, label, arrow);
    return true;
  };

  const modeButtonSpan = (className) => Object.assign(document.createElement("span"), {className});
  const createPortraitImage = (src) =>
    src ? Object.assign(document.createElement("img"), {src, alt: "", draggable: false}) : null;

  const createModePortrait = (mode, current) => {
    const portrait = modeButtonSpan("laolao-mode-button__portrait");
    portrait.dataset.mode = mode.id;
    portrait.setAttribute("aria-hidden", "true");
    if (current) portrait.classList.add("is-current");

    const halo = modeButtonSpan("laolao-mode-button__halo");
    const fx = modeButtonSpan("laolao-mode-button__fx");
    const bubbles = mode.id === "thinking" ? modeButtonSpan("laolao-mode-button__fx-bubbles") : null;
    if (bubbles) {
      bubbles.setAttribute("aria-hidden", "true");
      for (let index = 0; index < 3; index += 1) bubbles.append(document.createElement("i"));
    }
    const createSvg = document.createElementNS
      ? (tag) => document.createElementNS("http://www.w3.org/2000/svg", tag)
      : (tag) => document.createElement(tag);
    const star = createSvg("svg");
    // SVGAnimatedString is readonly in WebKit, so use the DOM attribute
    // instead of assigning className as we do for ordinary HTML spans.
    star.setAttribute("class", "laolao-mode-button__fx-star");
    star.setAttribute("viewBox", "0 0 42 42");
    star.setAttribute("aria-hidden", "true");
    const starPath = createSvg("path");
    starPath.setAttribute("pathLength", "96");
    starPath.setAttribute("d", "M21 3.5 25.9 15l12.4 1-9.4 8.1 2.8 12.1L21 29.8l-10.7 6.4 2.8-12.1L3.7 16l12.4-1z");
    star.append(starPath);

    const avatar = createPortraitImage(mode.avatarSmall);
    // Only thinking mode has a bubble layer. append(null) would insert the
    // text "null", which also pushes the avatar out of its circle.
    portrait.append(...[halo, fx, bubbles, star, avatar].filter(Boolean));
    return portrait;
  };

  const replayModeSignature = (option) => {
    if (modeFxReduced() || option.classList.contains("laolao-mode-menu__option--dock-close")) return;
    modeSignatureCleanup.get(option)?.();
    option.classList.remove("laolao-mode-menu__option--fx-playing");
    void option.offsetWidth;
    option.classList.add("laolao-mode-menu__option--fx-playing");
    let timeoutId;
    const clean = () => {
      if (modeSignatureCleanup.get(option) !== clean) return;
      option.classList.remove("laolao-mode-menu__option--fx-playing");
      option.removeEventListener("animationend", onAnimationEnd);
      if (timeoutId !== undefined) window.clearTimeout(timeoutId);
      modeSignatureCleanup.delete(option);
    };
    const onAnimationEnd = (event) => {
      if (
        event.target === option.querySelector(".laolao-mode-button__portrait")
        && event.animationName === modeSignatureAnimation[option.dataset.mode]
      ) clean();
    };
    option.addEventListener("animationend", onAnimationEnd);
    modeSignatureCleanup.set(option, clean);
    timeoutId = window.setTimeout(clean, MODE_MENU_FX_ACTION_LIFETIME);
  };

  const prepareModeMenuOption = (option, mode, index, current = false) => {
    option.style.setProperty("--laolao-mode-fx-delay", `${index * 40}ms`);
    renderModeButton(option, mode, {current});
    const warm = () => {
      if (mode.plain || document.documentElement.getAttribute('data-laolao-mode') === 'metre') return;
      void motion.modeAssets(mode.id);
      window.PinkieModeTransitionFx?.warm?.(mode.id, {soon: true});
    };
    option.addEventListener("pointerenter", warm, {once: true});
    option.addEventListener("focus", warm, {once: true});
    option.addEventListener("pointerenter", () => replayModeSignature(option));
    option.addEventListener("focus", () => replayModeSignature(option));
  };

  // 在窄屏抽屉捕获之前处理 Esc，不截输入法或组合快捷键。
  const onModeMenuKey = (event) => {
    if (event.defaultPrevented || event.isComposing || event.keyCode === 229 ||
        event.altKey || event.ctrlKey || event.metaKey || (event.shiftKey && event.key !== "Tab")) return;
    const options = [...menu.querySelectorAll('[role="menuitemradio"]')];
    const index = options.indexOf(event.target), count = options.length;
    if (!count || (index < 0 && event.target !== menuAnchor)) return;
    // Classic exits the body-mounted menu and lets Tab continue from its trigger.
    if (event.key === "Tab" && classicModeMenu) return closeMenu(index >= 0);
    const next = {Home: 0, End: count - 1, ArrowDown: (index + 1) % count,
      ArrowUp: index <= 0 ? count - 1 : index - 1}[event.key];
    if (!Number.isInteger(next) && event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === "Escape") return closeMenu(true);
    options[next].focus({preventScroll: true});
  };

  const openMenu = (event) => {
    if (!trigger) return;
    if (menu) return closeMenu();
    const current = activeMode();
    menu = document.createElement("div");
    menu.className = "laolao-mode-menu laolao-mode-menu--fx laolao-mode-menu--fx-opening";
    menu.setAttribute("role", "menu");
    menu.setAttribute("aria-label", document.documentElement.getAttribute("data-laolao-mode") === "metre" ? "选择工作模式" : "选择碧琪的工作模式");
    modes.forEach((mode, index) => {
      const option = document.createElement("button");
      option.type = "button";
      option.className = "laolao-mode-menu__option";
      option.setAttribute("role", "menuitemradio");
      option.setAttribute("aria-checked", String(mode.id === current));
      prepareModeMenuOption(option, mode, index, mode.id === current);
      option.addEventListener("click", () => { void switchMode(mode, option); });
      menu.append(option);
    });
    const bounds = trigger.getBoundingClientRect();
    menu.style.left = `${Math.max(8, bounds.left)}px`;
    menu.style.top = `${bounds.bottom + 7}px`;
    document.body.append(menu);
    menuAnchor = trigger;
    trigger.setAttribute("aria-expanded", "true");
    classicModeMenu = current !== "metre";
    window.addEventListener("keydown", onModeMenuKey, true);
    if (event.detail === 0) menu.querySelector('[aria-checked="true"]')?.focus({preventScroll: true});
    const openedMenu = menu;
    window.setTimeout(() => openedMenu.classList.remove("laolao-mode-menu--fx-opening"), MODE_MENU_FX_ENTRY_LIFETIME);
  };

  const openWorkspaceDock = async (mode) => {
    const bridge = dockBridge();
    if (!bridge || isDockedWorkspace()) return;
    if (!(await ensureModeUnlocked(mode))) return;
    closeMenu();
    // A dock is a clean second workspace, not a copy of a cached recent chat.
    // Older native shells only accept the stable root session for each mode;
    // a recent-session key was silently rejected and made this control appear
    // to do nothing. Regular mode switching still uses remembered sessions.
    const sessionKey = mode.sessionKey;
    bridge.postMessage({ action: "open", mode: mode.id, sessionKey });
  };

  // Either half may ask the native shell to drop the companion: the shell's
  // "close" branch is source-agnostic, and the docked half is the one that
  // hosts the always-visible exit button (see syncDockExitButton). Refusing
  // the docked half here was what left a narrow split with no way back.
  const closeWorkspaceDock = () => {
    const bridge = dockBridge();
    if (!bridge) return;
    closeMenu();
    bridge.postMessage({ action: "close" });
  };

  const DOCK_EXIT_ID = "laolao-dock-exit";

  // Keep this control in existing chrome. A fixed body overlay covers text,
  // countdowns and selection targets in the companion workspace.
  const positionDockExit = (button) => {
    const visible = (node) => node && !node.closest("[hidden]")
      && node.getBoundingClientRect().height > 0 && window.getComputedStyle(node).visibility !== "hidden";
    const rail = document.documentElement.getAttribute("data-pinkie-study-desk") === "desk"
      ? document.querySelector("#pinkie-study-desk .rail") : null;
    const toolbar = [".topnav-shell__actions", ".dashboard-header__actions", ".pk-workspace-header", "header.topbar"]
      .map(selector => document.querySelector(selector)).find(node => visible(node) || (node &&
        window.getComputedStyle(node).display !== "none" && !node.closest("[hidden]") &&
        visible(node.closest("header.topbar, .pk-workspace-header"))));
    const host = visible(rail) ? rail : toolbar;
    if (!host) { button.remove(); return; }
    const placement = host === rail ? "rail" : "toolbar";
    if (button.dataset.pinkiePlacement !== placement) button.dataset.pinkiePlacement = placement;
    if (button.parentElement !== host) {
      if (placement === "rail") host.insertBefore(button, host.querySelector(".rail-nav"));
      else host.append(button);
    }
    if (button.style.top) button.style.removeProperty("top");
  };

  // The dock picker in the primary pane is the only exit a split used to have,
  // and it lives inside the sidebar — which becomes a collapsed overlay as soon
  // as the halves get narrow. A split with a hidden sidebar therefore had no
  // reachable way out. Give the docked half its own exit that never depends on
  // the sidebar, and keep it in sync because the flag is set before paint.
  const syncDockExitButton = () => {
    const existing = document.getElementById(DOCK_EXIT_ID);
    if (!isDockedWorkspace() || !hasWorkspaceDock()) {
      existing?.remove();
      return;
    }
    if (existing) {
      positionDockExit(existing);
      return;
    }
    const button = document.createElement("button");
    button.type = "button";
    button.id = DOCK_EXIT_ID;
    button.className = "laolao-dock-exit";
    button.setAttribute("aria-label", "退出分屏，收起右侧模式");
    button.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="4.5" width="17" height="15" rx="3"></rect><path d="M13.5 4.5v15"></path><path d="m17.5 9-3 3 3 3"></path></svg><span class="laolao-dock-exit__label" role="tooltip">退出分屏</span>';
    button.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      closeWorkspaceDock();
    });
    positionDockExit(button);
  };

  window.addEventListener("resize", syncDockExitButton);

  const openDockMenu = () => {
    if (!dockTrigger || !hasWorkspaceDock() || isDockedWorkspace()) return;
    if (menu) {
      closeMenu();
      return;
    }
    const current = activeMode();
    menu = document.createElement("div");
    menu.className = "laolao-mode-menu laolao-mode-menu--workspace-dock laolao-mode-menu--fx laolao-mode-menu--fx-opening";
    menu.setAttribute("role", "menu");
    menu.setAttribute("aria-label", "选择要在右侧分屏打开的模式");
    modes.filter((mode) => mode.id !== current).forEach((mode, index) => {
      const option = document.createElement("button");
      option.type = "button";
      option.className = "laolao-mode-menu__option";
      option.setAttribute("role", "menuitem");
      option.setAttribute("aria-label", `在右侧分屏打开${mode.label}`);
      prepareModeMenuOption(option, mode, index);
      option.addEventListener("click", () => { void openWorkspaceDock(mode); });
      menu.append(option);
    });
    // The companion has no decorative native title bar. Keep its sole close
    // action in the existing left-side split picker instead of spending a
    // whole 34px row above the second conversation.
    if (hasPrimaryWorkspaceSplit()) {
      const close = document.createElement("button");
      close.type = "button";
      close.className = "laolao-mode-menu__option laolao-mode-menu__option--dock-close";
      close.textContent = "关闭右侧分屏";
      close.setAttribute("aria-label", "关闭右侧分屏");
      close.addEventListener("click", closeWorkspaceDock);
      menu.append(close);
    }
    const bounds = dockTrigger.getBoundingClientRect();
    menu.style.left = `${Math.min(Math.max(8, bounds.right - 150), window.innerWidth - 168)}px`;
    menu.style.top = `${bounds.bottom + 7}px`;
    document.body.append(menu);
    menuAnchor = dockTrigger;
    dockTrigger.setAttribute("aria-expanded", "true");
    const openedMenu = menu;
    window.setTimeout(() => {
      openedMenu.classList.remove("laolao-mode-menu--fx-opening");
    }, MODE_MENU_FX_ENTRY_LIFETIME);
  };

  const syncDockTrigger = (identity) => {
    dockTrigger = document.querySelector(".laolao-mode-dock-trigger");
    if (isDockedWorkspace() || !hasWorkspaceDock()) {
      dockTrigger?.remove();
      dockTrigger = null;
      return;
    }
    if (dockTrigger && dockTrigger.parentElement !== identity) identity.append(dockTrigger);
    if (!dockTrigger) {
      dockTrigger = document.createElement("button");
      dockTrigger.type = "button";
      dockTrigger.className = "laolao-mode-dock-trigger";
      dockTrigger.setAttribute("aria-haspopup", "menu");
      dockTrigger.setAttribute("aria-expanded", "false");
      // A single framed split is much clearer than two overlapping cards at
      // this small size. It reads as “one window, two work areas” instead of
      // looking like duplicated buttons in the sidebar header.
      dockTrigger.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="4.5" width="17" height="15" rx="3"></rect><path d="M12 4.5v15"></path><path d="M6.5 8h2"></path><path d="M15.5 8h2"></path></svg>';
      dockTrigger.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        openDockMenu();
      });
      identity.append(dockTrigger);
    }
    dockTrigger.setAttribute("aria-label", "分屏工作区：在右侧打开另一个模式");
    dockTrigger.title = "分屏工作区";
  };

  const render = () => {
    const mode = modeById(activeMode());
    if (modeTransitionTargetId) {
      if (mode.id === modeTransitionTargetId) {
        document.documentElement.setAttribute("data-laolao-mode-pending", mode.id);
      }
      return;
    }
    rememberSession(currentSessionKey());
    syncModePresentation(mode);
    // Before the sidebar lookup: the split exit must survive a hidden sidebar.
    syncDockExitButton();
    const identity = (document.documentElement.dataset.pkWbCompact === '1' && document.querySelector('.pk-workspace-header__identity')) || document.querySelector(".sidebar-brand__identity") ||
      document.querySelector(".sidebar-brand");
    if (!identity) return;
    trigger = document.querySelector(".laolao-mode-switcher");
    if (!trigger) {
      trigger = document.createElement("button");
      trigger.type = "button";
      trigger.className = "laolao-mode-switcher";
      trigger.setAttribute("aria-haspopup", "menu");
      trigger.setAttribute("aria-expanded", "false");
      identity.append(trigger);
    }
    if (trigger.parentElement !== identity) { closeMenu(); identity.append(trigger); }
    // Lit can clone or replace the sidebar without removing this custom button.
    // cloneNode copies the DOM but never its listeners, so adopting a trigger
    // must also rebind it. A WeakSet marks real nodes, not cloned data attributes.
    if (!menuBoundTriggers.has(trigger)) {
      trigger.addEventListener("click", openMenu);
      menuBoundTriggers.add(trigger);
    }
    trigger.setAttribute("aria-label", `当前是${mode.label}，点这里切换模式`);
    const pending = pendingModePortraitFx;
    const shouldHoldOldPortrait = pending && !pending.armed && pending.to === mode.id &&
      trigger.dataset.mode === pending.from && trigger.querySelector(".laolao-mode-button__portrait");
    if (!shouldHoldOldPortrait) {
      const shouldSwapPortrait = Boolean(pending?.armed && pending.to === mode.id);
      renderModeButton(trigger, mode, {
        current: true,
        force: shouldSwapPortrait,
        animateSwap: shouldSwapPortrait,
        outgoingMode: shouldSwapPortrait ? modeById(pending.from) : null,
      });
      if (shouldSwapPortrait) pendingModePortraitFx = null;
    }
    syncDockTrigger(identity);
  };

  const closeOutsideMenu = (event) => {
    if (menu && !menu.contains(event.target) && !menuAnchor?.contains(event.target)) closeMenu();
  };
  document.addEventListener("pointerdown", closeOutsideMenu, true);
  document.addEventListener("focusin", (event) => { if (classicModeMenu) closeOutsideMenu(event); });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") closeMenu();
  });
  window.addEventListener("popstate", render);
  let renderQueued = false;
  // A shell that installs its bridge after the page scripts announces it two
  // ways: a `pinkie-native-bridge-ready` event, or by stamping
  // data-pinkie-platform on <html>. The dock check is a plain property read
  // with no DOM trace, so without an explicit wake-up an early render decides
  // there is no dock and removes the split entry for the whole session.
  let dockSettle = null;
  const onDockSettled = () => {
    if (!dockSettle || !hasWorkspaceDock()) return;
    const done = dockSettle;
    dockSettle = null;
    window.removeEventListener("pinkie-native-bridge-ready", done);
    render();
  };
  const modeMountSelector = ".laolao-mode-switcher, .laolao-mode-dock-trigger, .sidebar-brand__identity, .sidebar-brand, .pk-workspace-header__identity, .dashboard-header__breadcrumb-link, .topnav-shell__actions, #pinkie-study-desk, #pinkie-study-desk .rail, img.chat-avatar.assistant, .agent-chat__welcome, .laolao-classic-breadcrumb__mode";
  const modeObserver = window.Pinkie?.domWatch?.createObserver(records => {
    // A late bridge install stamps data-pinkie-platform on <html>; settle the
    // split-workspace entry before deciding whether a repaint is needed.
    if (dockSettle && records.some(record => record.type === "attributes"
        && record.target === document.documentElement)) onDockSettled();
    // Streaming text and our status clocks do not change the mode controls.
    // Only new/retired mount points and assistant avatars need reconciliation.
    const relevant = records.some(record => {
      if (record.type === "attributes") {
        return record.target === document.documentElement || record.target.matches?.("img.chat-avatar.assistant, .agent-chat__welcome img");
      }
      return [...record.addedNodes, ...record.removedNodes].some(node =>
        node.nodeType === 1 && (node.matches(modeMountSelector) || node.querySelector(modeMountSelector)));
    });
    if (!relevant || renderQueued) return;
    renderQueued = true;
    window.requestAnimationFrame(() => { renderQueued = false; render(); });
  });
  modeObserver?.watch(document.documentElement, {childList: true,
    attributes: true,
    attributeFilter: ["src", "data-pk-wb-compact", "data-pinkie-study-desk", "data-laolao-workspace-split", "data-laolao-workspace-dock", "data-pinkie-platform"],});
  const schedulePreload = () => window.setTimeout(() => {
    if (typeof window.requestIdleCallback === "function") {
      window.requestIdleCallback(() => { void preloadTransitions(); }, {timeout: 1200});
    } else {
      void preloadTransitions();
    }
  }, 120);
  // The Windows shell cannot inject its bridge until WebView2 reports the page
  // as loaded, so the scripts on that page routinely run first. The dock check
  // is a plain property read with no DOM trace, which means an observer that
  // only watches mount points never wakes up for it: one early render decided
  // there was no dock, removed the entry, and the split stayed gone for the
  // whole session.
  //
  // Two arrival signals, both event-driven, both handled without a second
  // observer: newer shells fire `pinkie-native-bridge-ready` after defining the
  // handlers; every shell also stamps data-pinkie-platform on <html> as the
  // bridge installs, which modeObserver already watches. No polling: this file
  // may not run background work, and one MutationObserver is the whole budget.
  const watchForWorkspaceDock = () => {
    if (hasWorkspaceDock()) return;
    dockSettle = onDockSettled;
    window.addEventListener("pinkie-native-bridge-ready", onDockSettled);
  };

  // A session that lives in another mode (a cross-mode sub-session, or the parent
  // it came from), opened from a card or a sidebar row: play the normal switch and
  // land on the exact session. If it is gone or archived, stay in the current mode.
  window.addEventListener("pinkie:open-session-in-mode", (event) => {
    const key = String(event.detail?.sessionKey || "");
    const modeId = modeIdForSession(key);
    if (!modeId || key.includes(":subagent:") || switching) return;
    if (modeId === activeMode()) { window.__laolaoSidebar?.navigateSession(key); return; }
    void switchMode(modeById(modeId), null, key);
  });

  window.addEventListener("load", schedulePreload, { once: true });
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", render, { once: true });
  else render();
  watchForWorkspaceDock();
})();
