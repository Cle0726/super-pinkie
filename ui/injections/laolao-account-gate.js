/* 桌面账号登录 / 邀请信注册 / 找回密码全屏门户 & Free 升档封蜡动效（DA1 正式接入）。
 * 复用 pinkie.official.* 真实网关接口，不另建账号系统。
 * 自动弹出条件：开屏结束、非分屏/设置页、本会话未跳过、反馈同意弹窗未显示、未登录且未配置可用模型。 */
(() => {
  "use strict";
  const Pinkie = window.Pinkie = window.Pinkie || {};
  if (Pinkie.accountGate) return;

  const DISMISSED_KEY = "pinkie:account-gate-dismissed";
  const preloadArt = (path) => {
    const url = typeof window.__pinkieAsset === "function" ? window.__pinkieAsset(path) : path;
    // 提前加载另一场景，切换时不用等请求。预载节点不挂进页面。
    document.createElement("img").src = url;
    return url;
  };
  const ready = () => typeof window.__laolaoSidebar?.gwRequest === "function";
  const gw = (method, params = {}, timeout = 20000) => {
    if (!ready()) return Promise.reject(new Error("还没连上碧琪，请稍等几秒再试。"));
    return window.__laolaoSidebar.gwRequest(method, params, timeout);
  };
  const call = (method, params = {}, timeout = 30000) => gw(`pinkie.official.${method}`, params, timeout);
  const plainError = (error) => {
    const text = String(error?.message || error || "");
    return /[㐀-鿿]/.test(text) ? text.replace(/^Error:\s*/, "") : "暂时连不上账号服务，请稍后重试。";
  };
  const reducedMotion = () =>
    document.documentElement.hasAttribute("data-pinkie-reduce-motion")
    || Boolean(window.__pinkieMotion?.reduce)
    || Boolean(typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches);

  const SYMBOLS = `
    <symbol id="pk-gate-balloons" viewBox="0 0 48 50"><g fill="none" stroke="currentColor" stroke-width="1.45">
      <path d="M11 28q9 3 13 18m14-18q-11 5-14 18m0-26v26"/>
      <ellipse cx="24" cy="11.5" rx="8" ry="10" fill="#e4b15e"/>
      <ellipse cx="11" cy="19" rx="8.4" ry="10.2" transform="rotate(-21 11 19)" fill="#99bed1"/>
      <ellipse cx="37" cy="19" rx="8.4" ry="10.2" transform="rotate(21 37 19)" fill="#99bed1"/>
      <path d="M24 42q-11-7-9-1 1 4 9 1 9-5 9-1 0 4-9 1l4 6m-4-6-5 6" stroke="#922949" stroke-width="2"/>
    </g></symbol>
    <symbol id="pk-gate-arrow" viewBox="0 0 24 24"><path d="M3 12h18m-7-7 7 7-7 7"/></symbol>
    <symbol id="pk-gate-mail" viewBox="0 0 24 24"><rect x="2" y="4.5" width="20" height="15" rx="2.5"/><path d="m3 6 9 7 9-7"/></symbol>
    <symbol id="pk-gate-ticket" viewBox="0 0 24 24"><path d="M3 5h18v4a3 3 0 0 0 0 6v4H3v-4a3 3 0 0 0 0-6zM15 6v2m0 3v2m0 3v2"/></symbol>
    <symbol id="pk-gate-person" viewBox="0 0 24 24"><circle cx="12" cy="8" r="4"/><path d="M4.5 21a7.5 6.5 0 0 1 15 0"/></symbol>
    <symbol id="pk-gate-lock" viewBox="0 0 24 24"><rect x="4.5" y="10" width="15" height="11" rx="2"/><path d="M7.5 10V7a4.5 4.5 0 0 1 9 0v3M12 14.5v2"/></symbol>
    <symbol id="pk-gate-eye" viewBox="0 0 24 24"><path d="M2 12Q12-3.5 22 12 12 27.5 2 12Z"/><circle cx="12" cy="12" r="3"/></symbol>
    <symbol id="pk-gate-moon" viewBox="0 0 24 24"><path d="M20.8 14.4A9.2 9.2 0 0 1 9.6 3.2a9.1 9.1 0 1 0 11.2 11.2Z"/></symbol>
    <symbol id="pk-gate-sun" viewBox="0 0 24 24"><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.4 1.4m11.2 11.2L19 19M19 5l-1.4 1.4M6.4 17.6 5 19"/></symbol>
    <symbol id="pk-gate-back" viewBox="0 0 24 24"><path d="M21 12H3m7-7-7 7 7 7"/></symbol>
  `;
  const icon = (id) => `<svg aria-hidden="true"><use href="#pk-gate-${id}"/></svg>`;

  // ── Free → Plus / Pro / Max 升档动效与判定（严守 DA1 边界：仅同账号、Free、未过期、已确认新档位且非减少动效时播放） ──
  const ROSE_PETALS = Array.from({length: 6}, (_, i) =>
    `<path transform="rotate(${60 * i})" d="M0 0Q-8-5-4-10Q-1-14 0-11Q4-14 5-9Q6-4 0 0ZM0-2V-8"/>`).join("");

  function upgradeTarget(before, after) {
    if (!before?.loggedIn || before.expired || !before.username || before.username !== after?.username
      || !after?.loggedIn || after.error || after.expired || before.membership?.plan !== "free") {
      return null;
    }
    const member = after.membership;
    if (!Array.isArray(member?.plans) || !["plus", "pro", "max"].includes(member.plan)) return null;
    const plan = member.plans.find((item) => item?.id === member.plan);
    return plan && Number.isFinite(plan.times) && plan.times > 1 ? plan : null;
  }

  function sealElement() {
    const node = document.createElement("div");
    node.className = "pinkie-plans__wax";
    node.setAttribute("aria-hidden", "true");
    node.innerHTML = `<svg viewBox="-24 -24 48 48"><circle r="21"/><circle r="17" stroke-dasharray="1 2.5"/>${ROSE_PETALS}<circle r="2.2" fill="currentColor"/></svg>`;
    return node;
  }

  const towerLevel = (times, most = 100) => {
    const clamped = Math.max(1, Number(times) || 1);
    const maxTimes = Math.max(2, Number(most) || 100);
    return Math.round(6 + (Math.log(clamped) / Math.log(maxTimes)) * 86);
  };

  function engravingHtml(times, most = 100) {
    const h = towerLevel(times, most);
    let lines = "";
    for (let i = 0; i <= h; i += 4) lines += `<path d="M10 ${110 - i}q38 18 76 0"/>`;
    return `<svg class="pinkie-plans__tower" viewBox="0 0 96 126" aria-hidden="true">
      <ellipse cx="48" cy="115" rx="45" ry="10" fill="currentColor" opacity=".09" stroke="none"/>
      <g class="pinkie-plans__layers">${lines}</g>
      <g class="pinkie-plans__lid" transform="translate(48,${110 - h})">
        <ellipse rx="38" ry="10" fill="var(--paper)"/><ellipse rx="34" ry="7.3" stroke-width=".7"/>
        <path fill="currentColor" stroke="none" d="M-16 0Q0-1 0-6Q0-1 16 0Q0 1 0 6Q0 1-16 0Z"/>
      </g></svg>`;
  }

  function celebrateUpgrade(sheet, fromItem, toItem, stamp, most = 100) {
    if (!sheet || !fromItem || !toItem || !stamp || reducedMotion() || typeof stamp.animate !== "function") return false;
    const box = toItem.getBoundingClientRect();
    const old = fromItem.getBoundingClientRect();
    if (!box.width || !old.width) return false;
    const dx = old.left - box.left;
    const dy = old.top - box.top;
    const arc = Math.min(98, Math.max(42, box.top * 0.45));
    const play = (node, frames, duration, delay = 0, easing = "cubic-bezier(.22,.75,.22,1)") =>
      node?.animate?.(frames, {duration, delay, easing, fill: "backwards"});
    const at = (p, lift, scale, rotation) => `translate(${dx * p}px,${dy * p - lift}px) scale(${scale}) rotate(${rotation}deg)`;

    const thread = sheet.querySelector(".pinkie-plans__thread");
    if (thread && Math.abs(dy) < 4 && dx < -80) {
      const bounds = sheet.getBoundingClientRect();
      const centre = stamp.getBoundingClientRect();
      const x = centre.left + centre.width / 2 - bounds.left;
      const y = centre.top + centre.height / 2 - bounds.top;
      const trace = thread.firstElementChild;
      if (trace) {
        trace.setAttribute("d", `M${x + dx} ${y} C${x + dx * 0.82} ${y - arc * 1.29} ${x + dx * 0.07} ${y - arc * 1.35} ${x} ${y}`);
        play(trace, [
          {strokeDashoffset: 1, opacity: 0},
          {strokeDashoffset: 0.5, opacity: 0.88, offset: 0.46},
          {strokeDashoffset: 0, opacity: 0.48, offset: 0.8},
          {strokeDashoffset: 0, opacity: 0},
        ], 1080, 0, "ease-in-out");
      }
    }
    play(stamp, [
      {transform: at(1, 0, 1, -10), offset: 0, easing: "ease-out"},
      {transform: at(0.88, arc * 0.58, 1.1, -19), offset: 0.21},
      {transform: at(0.42, arc, 1.32, 8), offset: 0.49, easing: "ease-out"},
      {transform: at(0, 30, 1.52, 3), offset: 0.72, easing: "cubic-bezier(.5,0,1,.6)"},
      {transform: at(0, 0, 0.88, -13), offset: 0.85, easing: "ease-out"},
      {transform: at(0, 2, 1.07, -9), offset: 0.93},
      {transform: at(0, 0, 1, -10)},
    ], 1100, 0, "linear");
    const rise = Math.max(0, towerLevel(Number(toItem.dataset.times), most) - towerLevel(1, most));
    const tower = toItem.querySelector(".pinkie-plans__tower");
    play(tower?.querySelector(".pinkie-plans__layers"), [{clipPath: `inset(${rise}px 0 0)`}, {clipPath: "inset(0px 0 0)"}], 660, 160);
    play(tower?.querySelector(".pinkie-plans__lid"), [{translate: `0 ${rise}px`}, {translate: "0 0"}], 660, 160);
    play(toItem.querySelector(".pinkie-plans__times b"), [{opacity: 0.32, transform: "translateY(8px)"}, {opacity: 1, transform: "none"}], 450, 470);
    play(toItem.querySelector(".pinkie-plans__wash"), [{transform: "scaleY(0)"}, {transform: "scaleY(1)"}], 720, 190);
    play(toItem.querySelector(".pinkie-plans__current"), [{opacity: 0}, {opacity: 1}], 230, 920);
    play(toItem.querySelector(".pinkie-plans__ripple"), [
      {opacity: 0, transform: "scale(.7)"},
      {opacity: 0.68, offset: 0.1},
      {opacity: 0, transform: "scale(2.2)"},
    ], 640, 928);
    play(sheet.querySelector(".pinkie-plans__receipt"), [{opacity: 0, transform: "translateY(6px)"}, {opacity: 1, transform: "none"}], 460, 910);
    for (const [i, spark] of [...toItem.querySelectorAll(".pinkie-plans__spark")].entries()) {
      const angle = (Math.PI * 2 * i) / 10;
      const distance = i % 2 ? 48 : 63;
      const shift = (r) => `translate(${r * Math.cos(angle)}px,${r * Math.sin(angle)}px)`;
      play(spark, [
        {opacity: 0, transform: `${shift(18)} scale(.2)`},
        {opacity: 1, offset: 0.32, transform: `${shift(distance * 0.74)} scale(1)`},
        {opacity: 0, transform: `${shift(distance)} scale(.1) rotate(43deg)`},
      ], 630 + (i % 3) * 87, 938 + i * 9);
    }
    return true;
  }
  // 四档页完整渲染（由 laolao-official-service.js 的 openPlans 调用），内置真实兑换与 Free 升档封蜡动效。
  function renderPlansSheet({layer, member, stateData, note = "", tone = "", upgrade = null, closePlans, usageText, dateOf, usageBar, redeem, onAfterRedeem, renderGifts, plainError: fmtErr}) {
    const mk = (tag, cls, parent, text) => {
      const node = document.createElement(tag);
      if (cls) node.className = cls;
      if (text !== undefined) node.textContent = String(text);
      if (parent) parent.appendChild(node);
      return node;
    };
    const sheet = mk("div", "pinkie-plans__sheet", null);
    const top = mk("header", "pinkie-plans__top", sheet);
    const title = mk("div", "", top);
    mk("span", "pinkie-plans__badge", title, "会员");
    mk("h2", "", title, member.notice ? "使用兑换码" : "四种档位");
    const used = mk("div", "pinkie-plans__used", title);
    mk("span", "", used, [
      usageText(member),
      member.resetsAt ? `${dateOf(member.resetsAt)}重置` : "",
      member.expiresAt ? `${member.name} ${dateOf(member.expiresAt)}到期` : "",
    ].filter(Boolean).join(" · "));
    usageBar(used, member);
    if (upgrade) {
      mk("p", "pinkie-plans__receipt", title, `Free → ${upgrade.name} · 已升级，周用量为免费档的 ${upgrade.times} 倍`);
    }
    const closeBtn = mk("button", "pinkie-plans__close", top, "✕");
    closeBtn.type = "button";
    closeBtn.setAttribute("aria-label", "关闭");
    closeBtn.addEventListener("click", closePlans);
    const thread = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    thread.setAttribute("class", "pinkie-plans__thread");
    thread.setAttribute("aria-hidden", "true");
    const trace = document.createElementNS("http://www.w3.org/2000/svg", "path");
    trace.setAttribute("pathLength", "1");
    trace.setAttribute("stroke-dasharray", "1");
    thread.append(trace);
    sheet.append(thread);
    const grid = mk("ul", "pinkie-plans__grid", sheet);
    const most = Math.max(2, ...member.plans.map((p) => p.times));
    const cards = new Map();
    let activeStamp = null;
    let input = null;
    for (const plan of member.plans) {
      const item = mk("li", "", grid);
      item.dataset.plan = plan.id;
      item.dataset.times = String(plan.times);
      cards.set(plan.id, item);
      mk("span", "pinkie-plans__wash", item).setAttribute("aria-hidden", "true");
      const current = plan.id === member.plan;
      const spot = mk("div", "pinkie-plans__spot", item);
      spot.setAttribute("aria-hidden", "true");
      mk("span", "pinkie-plans__ripple", spot);
      for (let i = 0; i < 10; i += 1) mk("i", "pinkie-plans__spark", spot);
      if (current) {
        item.setAttribute("aria-current", "true");
        activeStamp = sealElement();
        spot.append(activeStamp);
      }
      mk("strong", "pinkie-plans__name", item, plan.name);
      const wrap = mk("div", "pinkie-plans__engraving", item);
      wrap.innerHTML = engravingHtml(plan.times, most);
      const times = mk("div", "pinkie-plans__times", item);
      mk("b", "", times, `×${plan.times}`);
      mk("small", "", times, plan.id === "free" ? "基础用量" : `免费档的 ${plan.times} 倍用量`);
      const models = mk("ul", "pinkie-plans__models", item);
      for (const m of plan.models || []) mk("li", "", models, m);
      if (current) mk("em", "pinkie-plans__current", item, "当前档位");
      else if (plan.id !== "free") {
        const buy = mk("button", "pinkie-plans__buy", item, "未开放购买，请使用兑换码");
        buy.type = "button";
        buy.addEventListener("click", () => input?.focus());
      }
    }
    renderGifts?.(sheet);
    const form = mk("form", "pinkie-plans__redeem", sheet);
    mk("span", "pinkie-plans__ticket", form, "兑换码");
    input = mk("input", "", form);
    input.type = "text";
    input.autocomplete = "off";
    input.spellcheck = false;
    input.maxLength = 40;
    input.placeholder = "PINKIE-····-····";
    input.setAttribute("aria-label", "兑换码");
    const submitBtn = mk("button", "", form, "兑换");
    submitBtn.type = "submit";
    const status = mk("p", "pinkie-plans__status", sheet, note);
    status.setAttribute("role", "status");
    status.dataset.tone = tone; status.hidden = !note;
    Pinkie.plansSupport?.(sheet, member.payment, mk, member.supportAvailable);
    let redeeming = false;
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const code = input.value.trim();
      if (!code) {
        status.textContent = "请填写兑换码。";
        status.dataset.tone = "error";
        status.hidden = false;
        input.focus();
        return;
      }
      if (redeeming) return;
      const before = stateData ? {
        loggedIn: Boolean(stateData.loggedIn),
        expired: Boolean(stateData.expired),
        username: String(stateData.username || ""),
        membership: stateData.membership ? {plan: stateData.membership.plan} : null,
      } : null;
      redeeming = true;
      for (const node of form.elements) node.disabled = true;
      redeem(code).then((next) => {
        if (next === null) {
          for (const node of form.elements) node.disabled = false;
          input.focus();
          return;
        }
        const upgraded = upgradeTarget(before, next);
        if (!next?.membership) {
          onAfterRedeem(next || stateData, null, false);
          status.textContent = "兑换已提交，档位正在同步，请稍后刷新查看。";
          status.dataset.tone = "success";
          status.hidden = false;
          for (const node of form.elements) node.disabled = false;
          return;
        }
        onAfterRedeem(next, upgraded, true);
      }, (error) => {
        status.textContent = fmtErr(error);
        status.dataset.tone = "error";
        status.hidden = false;
        for (const node of form.elements) node.disabled = false;
        input.value = code;
        input.focus();
      }).finally(() => { redeeming = false; });
    });

    layer.replaceChildren(sheet);
    if (upgrade && activeStamp) {
      const fromItem = cards.get("free");
      const toItem = cards.get(upgrade.id);
      if (fromItem && toItem) {
        requestAnimationFrame(() => celebrateUpgrade(sheet, fromItem, toItem, activeStamp, most));
      }
    }
  }

  // ── 全屏账号门户（登录 / 邀请信注册 / 找回密码 / 欢迎使用碧琪） ──
  let layer = null;
  let opener = null;
  let abort = null;
  let resendTimer = null;
  let autoChecked = false;

  const isOpen = () => Boolean(layer && layer.isConnected);
  const markDismissed = () => { try { sessionStorage.setItem(DISMISSED_KEY, "1"); } catch {} };
  const wasDismissed = () => { try { return sessionStorage.getItem(DISMISSED_KEY) === "1"; } catch { return false; } };

  function close({dismiss = true, restoreFocus = true} = {}) {
    clearTimeout(resendTimer);
    resendTimer = null;
    if (dismiss) markDismissed();
    if (abort) { abort.abort(); abort = null; }
    if (!layer) return;
    layer.remove();
    layer = null;
    if (restoreFocus && opener?.isConnected) opener.focus({preventScroll: true});
    opener = null;
  }

  function open({view: initialView = "login", allowSkip = true} = {}) {
    if (!document.body) return null;
    opener = document.activeElement;
    if (layer) close({dismiss: false, restoreFocus: false});
    Pinkie.official?.loadSerif?.();
    // 门户打开时移除底层小的「先配一个模型」浮条，避免两层叠加。
    document.querySelector(".pinkie-model-guide")?.remove();

    const root = document.createElement("div");
    root.id = "pinkie-account-gate";
    root.setAttribute("role", "dialog");
    root.setAttribute("aria-modal", "true");
    root.setAttribute("aria-labelledby", "pk-gate-title");
    root.innerHTML = `
      <div class="pinkie-gate__atmos" aria-hidden="true"><div class="pinkie-gate__haze"></div><div class="pinkie-gate__drop"></div></div>
      <svg class="pinkie-gate__symbols" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">${SYMBOLS}</svg>
      <div class="pinkie-gate__frame">
        <header class="pinkie-gate__mast">
          <div class="pinkie-gate__brand">${icon("balloons")}Super Pinkie</div>
          <nav class="pinkie-gate__nav">
            <span class="pinkie-gate__switch" data-slot="switch"></span>
            <button type="button" class="pinkie-gate__icon pinkie-gate__theme" data-action="theme" aria-label="切换日夜模式"></button>
            ${allowSkip ? '<button type="button" class="pinkie-gate__skip" data-action="skip">暂先跳过</button>' : ""}
          </nav>
        </header>
        <main class="pinkie-gate__main">
          <section class="pinkie-gate__grid">
            <div class="pinkie-gate__cover" aria-hidden="true">
              <div class="pinkie-gate__wordmark" lang="en">Super <i>Pinkie</i></div>
              <div class="pinkie-gate__art" style="
                --desk-day: url('${preloadArt("/pinkie-account-desk.webp")}');
                --desk-night: url('${preloadArt("/pinkie-account-desk-night.webp")}');
                --letter-day: url('${preloadArt("/pinkie-account-letter.webp")}');
                --letter-night: url('${preloadArt("/pinkie-account-letter-night.webp")}')">
                <div class="pinkie-gate__glow"></div>
                <div class="pinkie-gate__dust"><i></i><i></i><i></i><i></i><i></i><i></i><i></i></div>
              </div>
            </div>
            <div class="pinkie-gate__binding" aria-hidden="true"><span>✧</span></div>
            <div class="pinkie-gate__page">
              <div class="pinkie-gate__kicker" data-slot="step"></div>
              <h1 id="pk-gate-title" tabindex="-1">欢迎回来</h1>
              <div class="pinkie-gate__subtitle" data-slot="subtitle"></div>
              <div class="pinkie-gate__content" data-slot="content"></div>
              <div class="pinkie-gate__status" role="status" aria-live="polite" data-slot="status"></div>
            </div>
          </section>
        </main>
        <footer class="pinkie-gate__footer">
          <span data-slot="notice">同一账号可在电脑与手机间联动；碧琪记住的喜好存在服务器，换电脑也在，设置里能关。也可随时改用自己的模型服务商。</span>
          <div class="pinkie-gate__tools" data-slot="tools"></div>
        </footer>
      </div>`;

    layer = root;
    abort = new AbortController();
    document.body.append(root);

    const q = (sel) => root.querySelector(sel);
    const byId = (id) => root.querySelector(`[data-field="${id}"]`);
    const content = q('[data-slot="content"]');
    const art = q(".pinkie-gate__art");
    const statusNode = q('[data-slot="status"]');
    const navSlot = q('[data-slot="switch"]');
    const toolsSlot = q('[data-slot="tools"]');
    const stepSlot = q('[data-slot="step"]');
    const titleSlot = q("#pk-gate-title");
    const subtitleSlot = q('[data-slot="subtitle"]');
    const themeBtn = q('[data-action="theme"]');
    const skipBtn = q('[data-action="skip"]');

    let email = "";
    let invite = "";
    let cooldown = 0;
    let busy = false;
    let signupOpen = false;
    let signupKnown = false;
    let openToken = 0;

    const syncThemeButton = () => {
      const dark = Boolean(window.__pinkieNight?.on)
        || document.documentElement.hasAttribute("data-pinkie-night")
        || document.documentElement.getAttribute("data-theme-mode") === "dark";
      themeBtn.innerHTML = icon(dark ? "sun" : "moon");
      themeBtn.setAttribute("aria-label", dark ? "切换到日间模式" : "切换到夜间模式");
    };
    syncThemeButton();
    themeBtn.addEventListener("click", () => {
      if (window.__pinkieNight?.toggle) window.__pinkieNight.toggle(themeBtn);
      else document.documentElement.toggleAttribute("data-pinkie-night");
      syncThemeButton();
    });
    const syncPaused = () => {
      const hidden = Boolean(document.hidden);
      const unfocused = typeof document.hasFocus === "function" && !document.hasFocus();
      root.toggleAttribute("data-paused", hidden || unfocused);
    };
    syncPaused();
    document.addEventListener("visibilitychange", syncPaused, {signal: abort.signal});
    window.addEventListener("blur", syncPaused, {signal: abort.signal});
    window.addEventListener("focus", syncPaused, {signal: abort.signal});
    window.addEventListener("pinkie:night", syncThemeButton, {signal: abort.signal});

    if (skipBtn) {
      skipBtn.addEventListener("click", () => close({dismiss: true}));
    }
    root.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && allowSkip && !busy) {
        event.preventDefault();
        event.stopPropagation();
        close({dismiss: true});
      }
    }, {signal: abort.signal});

    const mkBtn = (parent, label, handler, symbol = "", cls = "") => {
      const b = document.createElement("button");
      b.type = "button";
      if (cls) b.className = cls;
      if (symbol) b.innerHTML = icon(symbol);
      b.append(label);
      b.addEventListener("click", handler);
      parent.append(b);
      return b;
    };

    const setInfo = (text, ok = false) => {
      statusNode.textContent = text || "";
      statusNode.toggleAttribute("data-ok", Boolean(ok));
    };

    const failField = (id, text) => {
      const field = byId(id);
      if (field) {
        field.setAttribute("aria-invalid", "true");
        field.focus();
      }
      setInfo(text, false);
    };

    const validEmail = (value) => Boolean(value) && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);

    const updateResend = () => {
      clearTimeout(resendTimer);
      const b = root.querySelector('[data-action="resend"]');
      if (!b || !root.isConnected) return;
      const left = Math.max(0, Math.ceil((cooldown - Date.now()) / 1000));
      b.disabled = busy || left > 0;
      b.textContent = left ? `重发（${left}s）` : "重新发送";
      if (left) resendTimer = setTimeout(updateResend, 500);
    };

    const setBusy = (value) => {
      busy = value;
      root.setAttribute("aria-busy", String(value));
      for (const node of root.querySelectorAll('.pinkie-gate__content :is(button,input), .pinkie-gate__switch button, .pinkie-gate__tools button')) {
        node.disabled = value;
      }
      updateResend();
    };

    const run = async (label, task) => {
      if (busy) return;
      setBusy(true);
      setInfo(label, true);
      try { await task(); }
      catch (error) { setInfo(plainError(error), false); }
      finally { if (root.isConnected) setBusy(false); }
    };

    const setFrame = (view, step, title, sub) => {
      clearTimeout(resendTimer);
      root.dataset.view = view;
      art.dataset.scene = view === "login" || view === "done" ? "desk" : "letter";
      stepSlot.textContent = step;
      titleSlot.textContent = title;
      subtitleSlot.textContent = sub;
      content.replaceChildren();
      navSlot.replaceChildren();
      toolsSlot.replaceChildren();
      setInfo("");
      if (view === "signup" || view === "code") {
        navSlot.innerHTML = "<span>已有账号？</span>";
        mkBtn(navSlot, "去登录", showLogin);
      } else if (view === "forgot") {
        mkBtn(navSlot, "返回登录", showLogin, "back");
      }
      if (allowSkip && view !== "done") {
        mkBtn(toolsSlot, "使用自己的模型密钥", () => {
          close({dismiss: true, restoreFocus: false});
          if (typeof window.__pinkieModelSetup?.openSettings === "function") {
            window.__pinkieModelSetup.openSettings();
          } else {
            const gear = document.querySelector('a[href="/settings/general"], a[href$="/settings/general"]');
            if (gear) gear.click(); else location.assign("/settings/general" + location.hash);
          }
        });
      }
      titleSlot.focus({preventScroll: true});
    };

    const fieldMarkup = (id, label, symbol, placeholder, type, auto, max, extraClass = "") => `
      <label><span>${label}</span><span class="pinkie-gate__control">${icon(symbol)}
        <input data-field="${id}" class="${extraClass}" type="${type}" autocomplete="${auto}"
          placeholder="${placeholder}" autocapitalize="none" spellcheck="false" maxlength="${max}">
      </span></label>`;

    const passwordMarkup = (create) => `<div class="pinkie-gate__password">
      ${fieldMarkup("password", create ? "设置密码" : "密码", "lock", create ? "8 至 64 位" : "输入密码",
        "password", create ? "new-password" : "current-password", 64)}
      <button type="button" class="pinkie-gate__icon" data-action="reveal" aria-label="显示密码">${icon("eye")}</button>
    </div>`;

    const mountForm = (markup, actionLabel, onSubmit) => {
      content.innerHTML = `<form novalidate>${markup}<button class="pinkie-gate__primary" type="submit">${actionLabel} ${icon("arrow")}</button></form>`;
      const formEl = content.firstElementChild;
      formEl.addEventListener("submit", (event) => {
        event.preventDefault();
        if (!busy) onSubmit();
      });
      formEl.addEventListener("input", (event) => {
        event.target?.removeAttribute?.("aria-invalid");
        setInfo("");
      });
      const revealBtn = formEl.querySelector('[data-action="reveal"]');
      if (revealBtn) {
        revealBtn.addEventListener("click", () => {
          const input = byId("password");
          if (!input) return;
          const showing = input.type === "password";
          input.type = showing ? "text" : "password";
          revealBtn.setAttribute("aria-label", showing ? "隐藏密码" : "显示密码");
        });
      }
      return formEl;
    };

    const handleApiError = (error) => {
      const code = error?.code || "";
      const msg = error?.message || "暂时未完成，请稍后再试。";
      if (code === "SIGNUP_CLOSED") { signupOpen = false; showLogin(); }
      else if (code === "LOGIN_AFTER_SIGNUP" || code === "EMAIL_TAKEN") { invite = ""; showLogin(); }
      else if (code === "INVITE_FULL" || code === "BAD_INVITE") { showSignup(); return failField("invite", msg); }
      else if (code === "BAD_CODE" && byId("code")) return failField("code", msg);
      setInfo(msg, code === "LOGIN_AFTER_SIGNUP");
    };

    const sendSignupCode = (again) => {
      if (again && Date.now() < cooldown) return;
      void run("正在发送验证码…", async () => {
        const reply = await call("signupCode", {email, invite}, 30000);
        if (reply?.error) return handleApiError(reply.error);
        if (!reply?.ok) return setInfo("未能确认发信结果，请稍后再试。");
        cooldown = Date.now() + (Number(reply.wait) || 60) * 1000;
        if (!again) showCode();
        else {
          const codeField = byId("code");
          if (codeField) codeField.value = "";
          setInfo("已重新发送验证码。", true);
        }
        updateResend();
        byId("code")?.focus();
      });
    };

    const submitAuth = (method, params) => {
      void run(method === "signup" ? "正在注册并登录…" : "正在登录…", async () => {
        const pwInput = byId("password");
        const pwValue = pwInput?.value || "";
        let result;
        try {
          result = await call(method, {...params, password: pwValue}, 60000);
        } finally {
          if (pwInput) pwInput.value = "";
        }
        if (result?.error) return handleApiError(result.error);
        if (!result?.loggedIn || result.expired) return setInfo("未能确认登录状态，请重新登录。");
        invite = "";
        email = "";
        Pinkie.official?.syncAfterAuth?.(result);
        setFrame("done", "账号已登录", method === "signup" ? "欢迎使用碧琪" : "登录成功",
          "已连接官方服务，现在就能和碧琪开始聊天。");
        const member = result.membership;
        if (member) {
          const box = document.createElement("div");
          box.className = "pinkie-gate__result";
          const strong = document.createElement("strong");
          strong.textContent = member.plan === "free" ? "Free" : member.name;
          const span = document.createElement("span");
          span.textContent = member.usedPercent >= 100 ? "本周用量已用完" : `本周已用 ${member.usedPercent}%`;
          box.append(strong, span);
          content.append(box);
        }
        mkBtn(content, "开始和碧琪聊天", () => close({dismiss: true, restoreFocus: false}), "arrow", "pinkie-gate__primary");
        content.querySelector(".pinkie-gate__primary")?.focus({preventScroll: true});
      });
    };

    function showSignup() {
      if (!signupOpen) return showLogin();
      setFrame("signup", "第 1 步　/　共 2 步", "创建碧琪账号", "用同一个账号登录电脑和手机。");
      mountForm(
        fieldMarkup("email", "邮箱", "mail", "你的邮箱地址", "email", "email", 50)
        + fieldMarkup("invite", "邀请码", "ticket", "输入收到的邀请码", "text", "off", 40),
        "发送验证码",
        () => {
          email = (byId("email")?.value || "").trim().toLowerCase();
          invite = (byId("invite")?.value || "").trim();
          if (!validEmail(email)) return failField("email", "请填写有效的邮箱地址。");
          if (!invite) return failField("invite", "请填写邀请码。");
          sendSignupCode(false);
        },
      );
      if (byId("email")) byId("email").value = email;
      if (byId("invite")) byId("invite").value = invite;
    }

    function showCode() {
      setFrame("code", "第 2 步　/　共 2 步", "验证邮箱", `验证码已发到 ${email}`);
      mkBtn(subtitleSlot, "修改邮箱", showSignup);
      const codeField = fieldMarkup("code", "邮箱验证码", "mail", "6 位验证码", "text", "one-time-code", 6, "pinkie-gate__code-input");
      const formEl = mountForm(
        `<div class="pinkie-gate__line">${codeField}<button type="button" data-action="resend">重新发送</button></div>`
        + fieldMarkup("name", "名字<small>选填</small>", "person", "希望碧琪怎么称呼你？", "text", "nickname", 20)
        + passwordMarkup(true),
        "注册并登录",
        () => {
          const code = (byId("code")?.value || "").trim();
          const pw = byId("password")?.value || "";
          if (!/^[a-z0-9]{6}$/i.test(code)) return failField("code", "请输入邮件中的 6 位验证码，可以包含字母。");
          if (pw.length < 8) return failField("password", "密码至少需要 8 位。");
          submitAuth("signup", {email, invite, code, name: (byId("name")?.value || "").trim()});
        },
      );
      formEl.querySelector('[data-action="resend"]')?.addEventListener("click", () => sendSignupCode(true));
      updateResend();
    }

    function showLogin() {
      invite = "";
      setFrame("login", "账号登录", "欢迎回来",
        signupOpen || !signupKnown ? "输入你的账号或邮箱，继续使用碧琪。" : "输入你的账号或邮箱继续使用；暂未开放新注册。");
      const formEl = mountForm(
        fieldMarkup("username", "账号或邮箱", "person", "账号或邮箱", "text", "username", 80) + passwordMarkup(false),
        "登录",
        () => {
          const username = (byId("username")?.value || "").trim();
          if (!username) return failField("username", "请填写账号或邮箱。");
          if (!byId("password")?.value) return failField("password", "请填写密码。");
          submitAuth("login", {username});
        },
      );
      if (byId("username")) byId("username").value = email;
      const alt = document.createElement("div");
      alt.className = "pinkie-gate__alternatives";
      mkBtn(alt, "忘记密码？", () => {
        const u = (byId("username")?.value || "").trim();
        if (u.includes("@")) email = u;
        showForgot();
      });
      formEl.insertBefore(alt, formEl.querySelector(".pinkie-gate__primary"));
      if (signupOpen) {
        const join = document.createElement("div");
        join.className = "pinkie-gate__join";
        join.append("第一次使用碧琪？");
        mkBtn(join, "用邀请码注册", showSignup);
        content.append(join);
      }
    }

    function showForgot() {
      setFrame("forgot", "找回密码", "重设密码", "输入注册邮箱，我们会发送一封含有重设链接的邮件。");
      mountForm(
        fieldMarkup("email", "注册邮箱", "mail", "你的注册邮箱", "email", "email", 50),
        "发送重设邮件",
        () => {
          email = (byId("email")?.value || "").trim().toLowerCase();
          if (!validEmail(email)) return failField("email", "请填写有效的邮箱地址。");
          void run("正在发送…", async () => {
            const reply = await call("passwordCode", {email}, 30000);
            if (reply?.error) return handleApiError(reply.error);
            if (!reply?.ok) return setInfo("未能确认发信结果，请稍后重试。");
            setFrame("reset-sent", "找回密码", "请查收邮件", "如果该邮箱已注册，请在邮件里点开链接重设密码。");
            mkBtn(content, "返回登录", showLogin, "back", "pinkie-gate__primary");
          });
        },
      );
      if (byId("email")) byId("email").value = email;
    }

    const token = ++openToken;
    showLogin();
    // 没问到不等于没开放注册：网络或电脑慢时隔几秒再问，问到为止。
    const askSignup = (attempt = 0) => void call("signupStatus", {}, 15000).then((reply) => {
      if (!root.isConnected || token !== openToken) return;
      if (typeof reply?.open !== "boolean") throw new Error("signup status unavailable");
      signupKnown = true;
      signupOpen = reply.open;
      if (busy) return;
      if (!signupOpen && root.dataset.view === "login") {
        const note = root.querySelector('[data-slot="subtitle"]');
        if (note) note.textContent = "输入你的账号或邮箱继续使用；暂未开放新注册。";
      }
      if (initialView === "signup" || (initialView === "auto" && signupOpen)) {
        if (root.dataset.view === "login" && !byId("username")?.value && !byId("password")?.value) {
          showSignup();
          return;
        }
      }
      if (root.dataset.view === "login" && signupOpen && !content.querySelector(".pinkie-gate__join")) {
        const join = document.createElement("div");
        join.className = "pinkie-gate__join";
        join.append("第一次使用碧琪？");
        mkBtn(join, "用邀请码注册", showSignup);
        content.append(join);
      }
    }).catch(() => {
      if (root.isConnected && token === openToken) setTimeout(() => askSignup(attempt + 1), Math.min(30000, 3000 * 2 ** attempt));
    });
    askSignup();

    return root;
  }

  const openLogin = () => open({view: "login"});
  const openSignup = () => open({view: "signup"});

  // ── 首次启动自动展示（仅未登录 + 无可用模型时；绝不和开屏或反馈同意弹窗撞车；绝不干扰测试夹具） ──
  function skipContext() {
    const search = String(window.location?.search || "");
    if (search.includes("laolao-dock=1") || document.documentElement.getAttribute("data-laolao-workspace-dock") === "1") return true;
    if (String(window.location?.pathname || "").startsWith("/settings")) return true;
    if (wasDismissed() || isOpen()) return true;
    return false;
  }

  function waitForClearStage(done, waitFeedback = false, tries = 0) {
    if (skipContext()) return;
    if (document.getElementById("laolao-splash")) {
      window.addEventListener("laolao:splash-cleared", () => setTimeout(() => waitForClearStage(done, waitFeedback, 0), 120), {once: true});
      return;
    }
    if (document.getElementById("pinkie-feedback-onboarding")) {
      setTimeout(() => waitForClearStage(done, false, 0), 400);
      return;
    }
    // 正式版首次安装会先弹反馈同意弹窗；若后端仍标记 asked !== true，耐心等待弹窗出现并选完，绝不提前抢占或躲在后面空转。
    if (waitFeedback) {
      if (tries > 0 && tries % 5 === 0) {
        void gw("pinkie.feedback.status", {}, 6000).then((fb) => {
          if (skipContext()) return;
          if (!fb?.ok || fb.isRelease !== true || fb.asked === true) {
            waitForClearStage(done, false, 0);
          } else if (tries < 200) {
            setTimeout(() => waitForClearStage(done, true, tries + 1), 400);
          }
        }).catch(() => {
          if (tries < 200) setTimeout(() => waitForClearStage(done, true, tries + 1), 400);
        });
        return;
      }
      if (tries < 200) {
        setTimeout(() => waitForClearStage(done, true, tries + 1), 350);
      }
      return;
    }
    done();
  }

  async function checkAutoOpen(attempt = 0) {
    if (skipContext()) return false;
    if (!ready()) {
      if (attempt < 120) setTimeout(() => void checkAutoOpen(attempt + 1), 500);
      return false;
    }
    try {
      const [status, setup, fb] = await Promise.all([
        call("status", {}, 12000).catch(() => null),
        gw("pinkie.modelSetup.list", {}, 12000).catch(() => null),
        gw("pinkie.feedback.status", {}, 6000).catch(() => null),
      ]);
      if (skipContext()) return false;
      // 第一次启动时网关常常忙不过来：没回话就再问，别当成「不用登录」。
      if (!status || !setup) {
        if (attempt < 120) setTimeout(() => void checkAutoOpen(attempt + 10), 5000);
        return false;
      }
      if (status.loggedIn !== false || setup.needsSetup !== true) return false;
      const expectFeedback = Boolean(fb?.ok && fb?.isRelease === true && fb?.asked !== true);
      waitForClearStage(() => {
        if (skipContext()) return;
        open({view: "auto"});
      }, expectFeedback);
      return true;
    } catch {
      return false;
    }
  }

  function boot() {
    if (autoChecked) return;
    autoChecked = true;
    if (document.getElementById("laolao-splash")) {
      window.addEventListener("laolao:splash-cleared", () => setTimeout(() => void checkAutoOpen(0), 120), {once: true});
    } else {
      setTimeout(() => void checkAutoOpen(0), 250);
    }
  }

  Pinkie.accountGate = Object.freeze({
    open,
    close,
    openLogin,
    openSignup,
    checkAutoOpen,
    isOpen,
    upgradeTarget,
    celebrateUpgrade,
    engravingHtml,
    sealElement,
    renderPlansSheet,
  });

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot, {once: true});
  } else {
    boot();
  }
})();
