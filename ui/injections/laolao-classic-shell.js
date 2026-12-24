(() => {
  "use strict"; if (window.Pinkie?.classicShell) return;
  const asset = (p) => (window.__pinkieAsset ? window.__pinkieAsset(p) : p);
  const modes = {
    chat: { label: "唠嗑模式", agent: "main", avatar: asset("/laolao-mode-chat-hd.png") },
    project: { label: "项目模式", agent: "project", avatar: asset("/laolao-mode-project-hd.png") },
    thinking: { label: "想法模式", agent: "thinking", avatar: asset("/laolao-mode-thinking-hd.png") },
    learning: { label: "学习模式", agent: "learning", avatar: asset("/laolao-mode-learning-hd.png") },
    unrestricted: { label: "无限制模式", agent: "unrestricted", avatar: asset("/laolao-mode-unrestricted-hd.png") },
    metre: { label: "Metre", agent: "metre", avatar: asset("/laolao-mode-metre.svg") },
  };

  const activeMode = () => {
    const presented = document.documentElement.getAttribute("data-laolao-mode");
    if (modes[presented]) return presented;
    const session = new URLSearchParams(location.search).get("session") || "";
    if (session.startsWith("agent:main:")) return "chat";
    return Object.keys(modes).find((id) => session.startsWith(`agent:${id}:`)) ||
      localStorage.getItem("laolao:active-mode") || "chat";
  };

  const ensureBreadcrumbs = () => {
    const mode = modes[activeMode()] || modes.chat;
    document.querySelectorAll(".chat-pane__header-leading").forEach((host) => {
      let breadcrumb = host.querySelector(":scope > .laolao-classic-breadcrumb");
      if (!breadcrumb) {
        breadcrumb = document.createElement("div");
        breadcrumb.className = "laolao-classic-breadcrumb";
        breadcrumb.innerHTML = [
          '<strong class="laolao-classic-breadcrumb__mode"></strong>',
          '<span class="laolao-classic-breadcrumb__sep">›</span>',
          '<span class="laolao-classic-breadcrumb__agent">碧琪</span>',
          '<span class="laolao-classic-breadcrumb__sep">›</span>',
          '<em>聊天</em>',
        ].join("");
        host.append(breadcrumb);
      }
      breadcrumb.querySelector(".laolao-classic-breadcrumb__mode").textContent = mode.label;
    });
  };

  const ensureNavigation = () => {
    const nav = document.querySelector("aside.sidebar .sidebar-nav");
    if (!nav) return;
    const homeLabel = nav.querySelector(".nav-item--home .nav-item__text");
    if (homeLabel && homeLabel.textContent !== "概览") homeLabel.textContent = "概览";

    /* Use the upstream More control as the single source of truth. */
    nav.querySelectorAll(":scope > .laolao-classic-more").forEach((node) => {
      if (!node.closest(".nav-section--more")) node.remove();
    });
    const more = nav.querySelector(":scope > .nav-section.nav-section--more > .nav-section__label");
    if (more) {
      more.classList.add("laolao-classic-more");
      more.setAttribute("type", "button");
    }

    const create = document.querySelector(".sidebar-session-toolbar .sidebar-new-session");
    if (create && !create.querySelector(".laolao-classic-new-label")) {
      const label = document.createElement("span");
      label.className = "laolao-classic-new-label";
      label.textContent = "新会话";
      create.append(label);
    }
  };

  const ensureFooterBrand = () => {
    const mode = modes[activeMode()] || modes.chat;
    const button = document.querySelector(".sidebar-shell__footer .sidebar-identity-card");
    if (!button) return;
    button.setAttribute("aria-label", "碧琪设置");
    button.setAttribute("title", "碧琪设置");
    const name = button.querySelector(".sidebar-identity-card__name");
    if (name) {
      name.textContent = "碧琪设置";
      name.setAttribute("title", "碧琪设置");
    }
    const avatar = button.querySelector(".viewer-avatar--footer");
    if (!avatar) return;
    avatar.setAttribute("aria-label", "碧琪设置");
    let image = avatar.querySelector(":scope > img.laolao-classic-account-avatar");
    if (!image) {
      image = document.createElement("img");
      image.className = "laolao-classic-account-avatar";
      image.alt = "";
      image.draggable = false;
      avatar.replaceChildren(image);
    }
    if (image.getAttribute("src") !== mode.avatar) image.setAttribute("src", mode.avatar);
  };

  /* Keep the always-visible footer deliberately small. Native controls stay
     mounted (and therefore keep their original listeners/state), while this
     overflow menu forwards to them. Nothing is removed or reimplemented. */
  const footerSecondaryActions = [
    {
      key: "fullscreen",
      selectors: "#pinkie-window-fullscreen",
      label: (node) => node.getAttribute("aria-label")?.replace(/\s*\([^)]*\)\s*$/, "") || "全屏显示",
    },
    {
      key: "theme",
      selectors: '.theme-mode-toggle, [aria-label^="颜色模式"], [title^="颜色模式"], [aria-label^="配色"]',
      label: (node) => {
        const label = node.getAttribute("aria-label") || node.title || "";
        const mode = /系统/.test(label) ? "跟随系统" : /深色/.test(label) ? "深色" : /浅/.test(label) ? "浅色" : "配色";
        return `外观 · ${mode}`;
      },
      icon: '<path d="M19 14.5A7 7 0 0 1 9.5 5a7.5 7.5 0 1 0 9.5 9.5Z"></path>',
    },
    {
      key: "pair",
      selectors: '[aria-label*="配对移动设备"], [title*="配对移动设备"]',
      label: () => "配对移动设备",
      icon: '<rect x="7.5" y="3" width="9" height="18" rx="2"></rect><path d="M10.5 17.5h3"></path>',
    },
    {
      key: "memory",
      selectors: ".laolao-memory-entry",
      label: () => "长期记忆",
      icon: '<path d="M6 4.5h9a3 3 0 0 1 3 3v12H8a2 2 0 0 1-2-2v-13Z"></path><path d="M8 19.5a2 2 0 0 1 2-2h8M9.5 8h5M9.5 11h5"></path>',
    },
    {
      key: "docs",
      selectors: '.sidebar-shell__footer a[href*="docs.openclaw.ai"], .sidebar-shell__footer [aria-label="文档"]',
      label: () => "帮助文档",
      icon: '<path d="M6 3.5h8l4 4v13H6z"></path><path d="M14 3.5v4h4M9 12h6M9 15h6"></path>',
    },
    {
      key: "update",
      selectors: "#pinkie-manual-update",
      label: () => "检查更新",
      icon: '<path d="M18.5 8A7 7 0 1 0 19 14"></path><path d="M18.5 3.5V8h-4.5"></path>',
    },
    {
      key: "presentation",
      selectors: "#pinkie-laser-entry",
      label: () => "演示工具",
      icon: '<path d="M4 20 14 10M13 4l1-2 1 2 2 1-2 1-1 2-1-2-2-1zM18 13l.7-1.4.7 1.4 1.4.7-1.4.7-.7 1.4-.7-1.4-1.4-.7z"></path>',
    },
    {
      key: "presentation-settings",
      selectors: "#pinkie-laser-entry",
      label: () => "演示工具设置",
      icon: '<circle cx="12" cy="12" r="3"></circle><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6 7 7M17 17l1.4 1.4M18.4 5.6 17 7M7 17l-1.4 1.4"></path>',
    },
  ];

  let footerMenu = null, footerMenuButton = null, footerAnchor = null; // 菜单贴着打开它的按钮：账号条或「更多工具」
  const menuAnchor = () => (footerAnchor?.isConnected ? footerAnchor : footerMenuButton);

  const footerItemFor = (node) => {
    if (!node) return null;
    const group = node.closest?.(".sidebar-footer-actions") || node.closest?.(".sidebar-footer-bar");
    if (!group) return node;
    let item = node;
    while (item.parentElement && item.parentElement !== group) item = item.parentElement;
    return item.parentElement === group ? item : node;
  };

  const menuItems = () => [...footerMenu.children].filter(item => item.getAttribute("role") === "menuitem" && !item.disabled && !item.hidden
    && !item.closest('[inert], [aria-hidden="true"]') && item.getClientRects().length && getComputedStyle(item).visibility === "visible");
  const composingKey = (event) => event.isComposing || event.keyCode === 229;
  const closeFooterMenu = (restoreFocus = false) => {
    if (!footerMenu || footerMenu.hidden) return;
    const anchor = menuAnchor();
    footerMenu.hidden = true; footerMenu.removeAttribute("tabindex"); anchor?.setAttribute("aria-expanded", "false");
    if (restoreFocus && anchor?.isConnected) anchor.focus({ preventScroll: true });
  };
  const openFooterMenu = (edge) => {
    if (footerMenu.hidden && renderFooterMenu()) {
      footerMenu.hidden = false; menuAnchor()?.setAttribute("aria-expanded", "true");
      document.querySelectorAll(".pinkie-sidebar-tooltip").forEach(node => node.remove()); positionFooterMenu(); footerMenu.scrollTop = 0;
    }
    if (!footerMenu.hidden && edge !== undefined) (menuItems().at(edge) || Object.assign(footerMenu, {tabIndex: -1})).focus();
  };
  const handleFooterKeys = (event) => {
    if (activeMode() === "metre" || event.defaultPrevented || composingKey(event) || event.altKey || event.ctrlKey || event.metaKey) return;
    const {key} = event, inside = event.currentTarget === footerMenu, arrow = key === "ArrowDown" || key === "ArrowUp";
    if (key === "Tab") return closeFooterMenu(inside); // Let default Tab continue from the opener.
    if (!arrow && !(inside && ["Home", "End", "Escape"].includes(key))) return;
    event.preventDefault(); event.stopPropagation();
    if (!inside) return openFooterMenu(key === "ArrowUp" ? -1 : 0);
    if (key === "Escape") return closeFooterMenu(true);
    const items = menuItems(), index = items.indexOf(document.activeElement);
    const offset = key === "ArrowDown" ? index + 1 : Math.max(0, index) - 1;
    (key === "Home" ? items[0] : key === "End" ? items.at(-1) : items[(offset + items.length) % items.length])?.focus();
  };

  const positionFooterMenu = () => {
    const anchor = menuAnchor();
    if (!footerMenu || !anchor || footerMenu.hidden) return;
    const {left, top} = anchor.getBoundingClientRect(), width = 190, bottom = Math.max(8, window.innerHeight - top + 8);
    footerMenu.style.left = `${Math.max(8, Math.min(left, window.innerWidth - width - 8))}px`;
    footerMenu.style.bottom = `${bottom}px`; footerMenu.style.maxHeight = `${Math.max(140, window.innerHeight - bottom - 12)}px`;
  };

  const actionNode = (spec) => [...document.querySelectorAll(spec.selectors)]
    .find((node) => !node.closest?.(".laolao-footer-overflow")) || null;

  const renderFooterMenu = (build = true) => {
    if (!footerMenu) return 0;
    const rows = [];
    let actionCount = 0;
    for (const spec of footerSecondaryActions) {
      const original = actionNode(spec);
      if (!original) continue;
      const originalItem = footerItemFor(original);
      if (spec.key.startsWith("presentation") && !["chat", "project", "thinking", "learning"].includes(activeMode())) {
        if (originalItem?.dataset.laolaoPolishSecondary === "1") {
          delete originalItem.dataset.laolaoFooterSecondary;
          delete originalItem.dataset.laolaoPolishSecondary;
        }
        continue;
      }
      if (originalItem && originalItem.dataset.laolaoFooterSecondary !== "1") originalItem.dataset.laolaoFooterSecondary = "1";
      if (spec.key.startsWith("presentation") && originalItem && originalItem.dataset.laolaoPolishSecondary !== "1") originalItem.dataset.laolaoPolishSecondary = "1";
      actionCount++;
      if (!build) continue;
      const row = document.createElement("button"); row.type = "button"; row.className = "laolao-footer-overflow__item";
      row.dataset.action = spec.key; row.setAttribute("role", "menuitem");
      row.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${spec.icon}</svg><span></span>`;
      row.querySelector("span").textContent = spec.label(original);
      row.disabled = original.matches?.(":disabled") === true;
      row.addEventListener("click", () => {
        closeFooterMenu();
        if (spec.key === "presentation-settings") window.__laolaoLaser?.openSettings?.(footerMenuButton);
        else original.click();
      });
      rows.push(row);
    }
    // 概览 and the 更多 pages moved here (Claude App keeps nothing above 新会话).
    const nav = document.querySelector("aside.sidebar .sidebar-nav");
    const moreSection = nav?.querySelector(":scope > .nav-section.nav-section--more");
    if (moreSection?.classList.contains("nav-section--collapsed") && !moreSection.dataset.laolaoOpened) {
      moreSection.dataset.laolaoOpened = "1";
      moreSection.querySelector(":scope > .nav-section__label")?.click();
    }
    const home = document.querySelector('aside.sidebar .sidebar-nav a.nav-item[href$="/overview"]') || document.querySelector("aside.sidebar .nav-item--home");
    const pages = [home, ...(moreSection?.querySelectorAll(".nav-section__items a[href], .nav-section__items .nav-item") || [])]
      .filter((node, index, list) => node && list.indexOf(node) === index);
    const mem = window.Pinkie?.membership;
    if (!build) return actionCount + pages.length + (mem?.menuRows ? 1 : 0);
    const account = mem?.menuRows?.(closeFooterMenu, () => { renderFooterMenu(); positionFooterMenu(); });
    const divider = () => { const node = document.createElement("div"); node.className = "laolao-footer-overflow__divider"; node.setAttribute("role", "separator"); return node; };
    if (account) rows.unshift(...account.head, ...(rows.length ? [divider()] : []));
    if (pages.length) rows.push(divider());
    for (const page of pages) {
      const label = (page.querySelector(".nav-item__text")?.textContent || page.textContent || "").trim();
      if (!label || /^(?:实例|节点|梦境)$/.test(label)) continue; // S11
      const row = document.createElement("button"); row.type = "button"; row.className = "laolao-footer-overflow__item laolao-footer-overflow__page";
      row.setAttribute("role", "menuitem");
      const icon = page.querySelector("svg")?.cloneNode(true);
      if (icon) { icon.setAttribute("aria-hidden", "true"); row.append(icon); }
      const span = document.createElement("span");
      span.textContent = page === home ? "概览" : /^Workboard$/i.test(label) ? "工作板" : /^Logbook$/i.test(label) ? "日志本" : label; row.append(span);
      row.addEventListener("click", () => { closeFooterMenu(); page.click(); });
      rows.push(row);
    }
    if (account?.foot.length) rows.push(divider(), ...account.foot);
    footerMenu.replaceChildren(...rows);
    return rows.length;
  };

  const ensureFooterMenu = () => {
    const footer = document.querySelector(".sidebar-shell__footer"), host = footer?.querySelector(".sidebar-footer-actions") || footer?.querySelector(".sidebar-footer-bar");
    if (!host) return closeFooterMenu();

    if (!footerMenu || !footerMenu.isConnected) {
      footerMenu = Object.assign(document.createElement("div"), {className: "laolao-footer-overflow", hidden: true});
      footerMenu.setAttribute("role", "menu"); footerMenu.setAttribute("aria-label", "更多工具");
      footerMenu.addEventListener("keydown", handleFooterKeys); document.body.append(footerMenu);
    }
    if (!footerMenuButton || !footerMenuButton.isConnected) {
      footerMenuButton = Object.assign(document.createElement("button"), {type: "button", className: "sidebar-brand__icon sidebar-footer-icon laolao-footer-more"});
      footerMenuButton.setAttribute("aria-label", "更多工具"); footerMenuButton.title = "更多工具";
      footerMenuButton.setAttribute("aria-haspopup", "menu"); footerMenuButton.setAttribute("aria-expanded", String(!footerMenu.hidden));
      footerMenuButton.innerHTML = window.PinkieIcons?.markup("more") || '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="6" cy="12" r="1.25"></circle><circle cx="12" cy="12" r="1.25"></circle><circle cx="18" cy="12" r="1.25"></circle></svg>';
      footerMenuButton.addEventListener("click", (event) => {
        event.preventDefault(); event.stopPropagation();
        const keyboard = event.detail === 0 && document.activeElement === footerMenuButton && activeMode() !== "metre";
        if (footerMenu.hidden) { footerAnchor = footerMenuButton; openFooterMenu(keyboard ? 0 : undefined); } else closeFooterMenu();
      });
      footerMenuButton.addEventListener("keydown", handleFooterKeys);
      host.append(footerMenuButton);
    }
    const hidden = renderFooterMenu(false) === 0; if (footerMenuButton.hidden !== hidden) footerMenuButton.hidden = hidden;
    positionFooterMenu();
  };

  // 账号条点开的也是这个菜单。
  (window.Pinkie ||= {}).accountMenu = (anchor, keyboard = false) => {
    ensureFooterMenu();
    if (footerMenu?.hidden === false) { const same = menuAnchor() === anchor; closeFooterMenu(); if (same) return; }
    footerAnchor = anchor;
    if (footerMenu) openFooterMenu(keyboard && activeMode() !== "metre" ? 0 : undefined);
  };
  window.addEventListener("pinkie:account", () => { if (footerMenu?.hidden === false) { renderFooterMenu(); positionFooterMenu(); } });

  // 输入框提示按模式换成碧琪的口吻；不带「先生」「老板」之类的称呼（用户想被怎么叫由人设按 USER.md 决定）。
  const COMPOSER_HINTS = {
    chat: "和碧琪聊点什么吧～",
    project: "这次要碧琪做什么？",
    thinking: "有什么想法，说给碧琪听听",
    learning: "今天想学点什么？",
    unrestricted: "想说什么都可以～",
    metre: "要做什么？",
  };
  const ensureComposerBrand = () => {
    const hint = COMPOSER_HINTS[document.documentElement.getAttribute("data-laolao-mode")] || "给碧琪发消息";
    document.querySelectorAll(".agent-chat__composer-shell textarea, .agent-chat__input textarea").forEach((input) => {
      if (input.getAttribute("placeholder") !== hint) {
        input.setAttribute("placeholder", hint);
      }
    });
  };

  const isFallbackRail = (node) => node?.dataset?.laolaoFallbackRail === "1";

  const moveLaunchers = (from, to) => {
    if (!from || !to || from === to) return;
    from.querySelectorAll(":scope > #pinkie-party-entry, :scope > #pinkie-roundtable-entry, :scope > #pinkie-power-entry")
      .forEach((entry) => to.append(entry));
  };

  const ensureFallbackRailControls = (rail) => {
    const injectedToggle = rail.querySelector(".laolao-classic-rail__toggle");
    if (injectedToggle) return;
    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "laolao-classic-rail__toggle";
    toggle.title = "折叠或展开左侧栏";
    toggle.setAttribute("aria-label", "折叠或展开左侧栏");
    toggle.addEventListener("click", () => {
      document.querySelector([
        'button[aria-label="折叠侧边栏"]',
        'button[aria-label="展开侧边栏"]',
      ].join(","))?.click();
    });
    rail.prepend(toggle);
  };

  const ensureRail = () => {
    if (!document.querySelector(".shell.shell--chat")) return;
    const workbench = document.querySelector(".chat-workbench");
    if (!workbench) return;

    const rails = [...document.querySelectorAll(".chat-workspace-rail")];
    const fallbacks = rails.filter(isFallbackRail);
    /* The upstream rail owns its own state and children. Never adopt it, move
       it, or tag it with our classes: native CSS targets its real workbench
       position from the first frame. We only retire our clearly marked
       fallback once the runtime provides its rail. */
    const nativeRail = rails.find((node) => !isFallbackRail(node) && node.parentElement === workbench) ||
      rails.find((node) => !isFallbackRail(node)) || null;

    if (nativeRail) {
      fallbacks.forEach((fallback) => {
        moveLaunchers(fallback, nativeRail);
        fallback.remove();
      });
      return;
    }

    let fallback = fallbacks.find((node) => node.parentElement === workbench) || fallbacks[0] || null;
    if (!fallback) {
      fallback = document.createElement("aside");
      fallback.className = "chat-workspace-rail chat-workspace-rail--collapsed";
      fallback.dataset.laolaoFallbackRail = "1";
      fallback.setAttribute("aria-label", "会话工作区");
      workbench.append(fallback);
    } else if (fallback.parentElement !== workbench) {
      /* Only our marked fallback is ever moved. A runtime-owned rail is left
         completely untouched, even on older layouts. */
      workbench.append(fallback);
    }

    fallbacks.forEach((other) => {
      if (other === fallback) return;
      moveLaunchers(other, fallback);
      other.remove();
    });
    ensureFallbackRailControls(fallback);
  };

  let pending = false;
  let observedWorkbench = null;
  let railObserver = null;

  const observeRailMount = () => {
    const workbench = document.querySelector(".chat-workbench");
    if (workbench === observedWorkbench) return;
    railObserver?.disconnect();
    observedWorkbench = workbench;
    if (!workbench || typeof MutationObserver !== "function") return;
    railObserver = new MutationObserver(() => schedule());
    railObserver.observe(workbench, { childList: true });
  };

  const render = () => {
    pending = false;
    /* 17：upstream 只在聊天页加 shell--chat；重新载入的 /cron 等正式页也做侧栏几步，聊天页专属的只在聊天页做，引导 / 启动中不动。 */
    const chat = document.querySelector("openclaw-app-shell .shell.shell--chat, .shell.shell--chat");
    const page = document.querySelector("openclaw-app-shell .shell, .shell");
    if (!chat && (!page || /\bshell--(?:onboarding|booting)\b/.test(page.className || ""))) return;
    if (document.documentElement.getAttribute?.("data-laolao-classic-shell") !== "1") document.documentElement.setAttribute("data-laolao-classic-shell", "1");
    if (chat) ensureBreadcrumbs();
    ensureNavigation();
    ensureFooterBrand();
    ensureFooterMenu();
    if (chat) { ensureComposerBrand(); observeRailMount(); ensureRail(); }
  };

  const schedule = () => {
    if (pending) return;
    pending = true;
    requestAnimationFrame(render);
  };

  window.addEventListener("popstate", schedule);
  window.addEventListener("laolao:modechange", () => { schedule(); setTimeout(ensureComposerBrand, 250); setTimeout(ensureComposerBrand, 900); });
  window.addEventListener("resize", positionFooterMenu);
  document.addEventListener?.("pointerdown", (event) => {
    if (footerMenu?.hidden) return;
    if (footerMenu?.contains(event.target) || footerMenuButton?.contains(event.target) || footerAnchor?.contains(event.target)) return;
    closeFooterMenu();
  }, true);
  document.addEventListener?.("keydown", (event) => {
    if (footerMenu?.hidden === false && ["Escape", "Tab"].includes(event.key)
      && (activeMode() === "metre" ? event.key === "Escape" : !event.defaultPrevented && !composingKey(event))) closeFooterMenu();
  });
  window.addEventListener("pagehide", () => railObserver?.disconnect(), { once: true });
  const mountSelector = '.shell--chat, .chat-workbench, .sidebar-shell__footer, .sidebar-nav, .dashboard-header__breadcrumb, .agent-chat__input, .sidebar-footer-actions';
  if (typeof MutationObserver === "function") {
    const mounts = window.Pinkie?.domWatch?.createObserver(records => {
      if (records.some(rec => [...rec.addedNodes, ...rec.removedNodes].some(
        node => node.matches?.(mountSelector) || node.querySelector?.(mountSelector)
          || (node.nodeType === 1 && rec.target.matches?.('.sidebar-footer-actions, .sidebar-footer-bar'))
      ))) schedule();
    });
    mounts?.watch(document.documentElement, {childList: true});
  } else {
    window.Pinkie?.domWatch?.poll(schedule, 1200);
  }
  window.addEventListener("pinkie:session-selected", () => { schedule(); setTimeout(ensureComposerBrand, 250); });
  window.addEventListener("pinkie:sidebar-gateway-ready", schedule);
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", schedule, { once: true });
  else schedule();
})();
