/* 设置里的「官方服务」卡片：用中转站账号登录，不用自己填密钥。
 * 登录后还有「手机连接」：开关、手机能不能看画面。同一个账号登录的手机自己就连上。
 * 后端：services/mode-architecture/official-service.mjs（pinkie.official.*、pinkie.phone.*）。
 * 密码只在登录那一次发给本机网关，成功后立刻清空输入框。样式沿用模型服务卡片。 */
(() => {
  "use strict";
  const Pinkie = window.Pinkie = window.Pinkie || {};
  if (Pinkie.official) return;
  const B = "pinkie-user-settings__button";
  const el = (tag, className, parent, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = String(text);
    if (parent) parent.appendChild(node);
    return node;
  };
  const btn = (label, className, parent, onClick) => {
    const node = el("button", className, parent, label);
    node.type = "button";
    node.addEventListener("click", onClick);
    return node;
  };
  const plainError = (error) => {
    const text = String(error?.message || error || "");
    return /[㐀-鿿]/.test(text) ? text.replace(/^Error:\s*/, "") : "操作没有完成，请稍后再试。";
  };
  const ready = () => typeof window.__laolaoSidebar?.gwRequest === "function";
  const request = (method, params = {}, timeout = 20000) => {
    if (!ready()) return Promise.reject(new Error("还没连上碧琪，请稍等几秒再试。"));
    return window.__laolaoSidebar.gwRequest(`pinkie.${method}`, params, timeout);
  };
  const call = (method, params, timeout) => request(`official.${method}`, params, timeout);
  const state = {body: null, status: null, data: null, busy: false, phone: null, phoneBox: null, briefing: null, usage: null, plans: null, redeeming: false};
  function setStatus(text, tone = "") {
    if (!state.status) return;
    state.status.textContent = text || "";
    state.status.dataset.tone = tone;
    state.status.hidden = !text;
  }
  function modelsChanged() {
    void window.__pinkieModelSetup?.refresh?.();
    void window.__pinkieModelSetup?.checkGuide?.();
    window.dispatchEvent(new CustomEvent("pinkie:models-changed"));
  }
  // 同一时间只做一件事；busy 时按钮全部不可点。
  async function run(busyText, work) {
    if (state.busy) return;
    state.busy = true;
    for (const node of state.body.querySelectorAll("button, input")) node.disabled = true;
    setStatus(busyText);
    try { await work(); }
    catch (error) { setStatus(plainError(error), "error"); }
    finally {
      state.busy = false;
      for (const node of state.body.querySelectorAll("button, input")) node.disabled = false;
    }
  }
  // ── 登录、注册（邮箱 + 邀请码，两步）、忘记密码 ──
  const draft = {email: "", invite: "", wait: 0};
  let view = "login", signupOpen = null;
  function loginField(form, label, type, autocomplete, value = "") {
    const wrap = el("label", "pinkie-model-setup__field", form);
    el("span", "", wrap, label);
    const input = el("input", "pinkie-model-setup__input", wrap);
    input.type = type; input.autocomplete = autocomplete; input.spellcheck = false; input.autocapitalize = "none"; input.value = value;
    return input;
  }
  // 换一屏：先画，再放提示（画的时候会按账号状态清掉提示）。
  function go(next, note = "", tone = "") {
    view = next;
    render();
    if (note) setStatus(note, tone);
    [...state.body.querySelectorAll("input")].find((input) => !input.value)?.focus({preventScroll: true});
  }
  const links = (parent, list) => {
    const row = el("div", "pinkie-official__links", parent);
    for (const [label, onClick] of list) btn(label, "pinkie-user-settings__text-button", row, onClick);
    return row;
  };
  function form(onSubmit, submitLabel) {
    const node = el("form", "pinkie-model-setup__wizard", state.body);
    node.noValidate = true;
    const submit = el("button", `${B} ${B}--primary`, null, submitLabel);
    submit.type = "submit";
    node.addEventListener("submit", (event) => { event.preventDefault(); onSubmit(node); });
    return {node, done: (extra) => { const actions = el("div", "pinkie-user-settings__actions", node); if (extra) actions.appendChild(extra); actions.appendChild(submit); return actions; }};
  }
  // 要填的没填就指出来。
  function filled(fields) {
    const missing = fields.find(([input]) => !input.value.trim());
    if (!missing) return true;
    setStatus(`请填写${missing[1]}。`, "error");
    missing[0].focus();
    return false;
  }
  // 重发按后端给的秒数倒计时。
  function countdown(button, label, seconds) {
    const until = Date.now() + seconds * 1000;
    const tick = () => {
      if (!button.isConnected) return;
      const left = Math.ceil((until - Date.now()) / 1000);
      button.disabled = left > 0;
      button.textContent = left > 0 ? `${label}（${left}）` : label;
      if (left > 0) setTimeout(tick, 500);
    };
    tick();
  }
  async function signedIn(data) {
    state.data = data;
    view = "login";
    render();
    if (!data.expired && !data.message) setStatus("已登录。", "success");
    modelsChanged();
  }
  function renderLogin() {
    if (view === "signup") return renderSignup();
    if (view === "code") return renderCode();
    if (view === "forgot") return renderForgot();
    const {node, done} = form(() => {
      if (!filled([[username, "账号或邮箱"], [password, "密码"]])) return;
      void run("正在登录…", async () => {
        try { await signedIn(await call("login", {username: username.value, password: password.value}, 60000)); }
        finally { password.value = ""; }
      });
    }, "登录");
    const username = loginField(node, "账号或邮箱", "text", "username", draft.email || state.data?.username || "");
    const password = loginField(node, "密码", "password", "current-password");
    done(); el("p", "pinkie-user-settings__hint", node, "碧琪记住的喜好会存在服务器，换电脑也在；「记住的你」里能关。");
    const row = links(node, [["忘记密码", () => { draft.email = username.value.includes("@") ? username.value.trim() : draft.email; go("forgot"); }]]);
    const offer = () => { if (signupOpen && row.isConnected) btn("注册", "pinkie-user-settings__text-button", row, () => go("signup")); };
    const ask = (n) => void call("signupStatus").then((reply) => { signupOpen = reply.open === true; offer(); }).catch(() => row.isConnected && setTimeout(() => ask(n + 1), Math.min(30000, 3000 * 2 ** n)));
    if (signupOpen !== null) offer(); else ask(0);
  }
  // 发验证码。第一步和第二步的「重新发送」都走这里。
  async function sendCode(next) {
    const reply = await call("signupCode", {email: draft.email, invite: draft.invite}, 30000);
    if (reply.error) {
      if (reply.error.code === "SIGNUP_CLOSED") { signupOpen = false; go("login", reply.error.message, "error"); }
      else setStatus(reply.error.message, "error");
      return;
    }
    draft.wait = Date.now() + (Number(reply.wait) || 60) * 1000;
    next();
  }
  function renderSignup() {
    const {node, done} = form(() => {
      if (!filled([[email, "邮箱"], [invite, "邀请码"]])) return;
      draft.email = email.value.trim(); draft.invite = invite.value.trim();
      void run("正在发送…", () => sendCode(() => go("code", `验证码发到了 ${draft.email}`, "success")));
    }, "发验证码");
    const email = loginField(node, "邮箱", "email", "email", draft.email);
    const invite = loginField(node, "邀请码", "text", "off", draft.invite);
    done();
    links(node, [["已有账号，去登录", () => go("login")]]);
  }
  function renderCode() {
    const {node, done} = form(() => {
      if (!filled([[code, "验证码"], [password, "密码"]])) return;
      if (password.value.length < 8) { setStatus("密码至少 8 位。", "error"); password.focus(); return; }
      void run("正在注册…", async () => {
        const reply = await call("signup", {email: draft.email, invite: draft.invite, code: code.value.trim(), name: name.value.trim(), password: password.value}, 60000);
        if (!reply.error) { draft.invite = ""; password.value = ""; await signedIn(reply); return; }
        if (reply.error.code === "EMAIL_TAKEN" || reply.error.code === "LOGIN_AFTER_SIGNUP") go("login", reply.error.message, reply.error.code === "EMAIL_TAKEN" ? "error" : "success");
        else setStatus(reply.error.message, "error");
      });
    }, "注册");
    // 验证码里有字母，不限制输入方式
    const code = loginField(node, "验证码", "text", "one-time-code");
    const name = loginField(node, "名字", "text", "nickname");
    name.maxLength = 40;
    const password = loginField(node, "密码", "password", "new-password");
    password.placeholder = "8 位以上"; password.maxLength = 64;
    const again = btn("重新发送", B, null, () => void run("正在发送…", () => sendCode(() => go("code", `验证码发到了 ${draft.email}`, "success"))));
    done(again);
    countdown(again, "重新发送", Math.max(0, Math.ceil((draft.wait - Date.now()) / 1000)));
    links(node, [["改邮箱", () => go("signup")]]);
    const lost = el("div", "pinkie-official__links", node);
    el("span", "", lost, "没收到？这个邮箱可能注册过");
    btn("去登录", "pinkie-user-settings__text-button", lost, () => go("login"));
  }
  function renderForgot() {
    const {node, done} = form(() => {
      if (!filled([[email, "邮箱"]])) return;
      draft.email = email.value.trim();
      void run("正在发送…", async () => {
        const reply = await call("passwordCode", {email: draft.email}, 30000);
        if (reply.error) { setStatus(reply.error.message, "error"); return; }
        setStatus("去邮箱里点链接", "success");
        countdown(node.querySelector('button[type="submit"]'), "再发一次", Number(reply.wait) || 60);
      });
    }, "发送邮件");
    const email = loginField(node, "邮箱", "email", "email", draft.email);
    done();
    links(node, [["返回登录", () => go("login")]]);
  }
  function renderAccount() {
    const data = state.data;
    const item = el("div", "pinkie-model-setup__provider", state.body);
    const head = el("div", "pinkie-model-setup__provider-head", item);
    const copy = el("div", "pinkie-model-setup__provider-copy", head);
    const title = el("div", "pinkie-model-setup__provider-title", copy, data.username || "已登录");
    if (data.isDefault) el("span", "pinkie-model-setup__badge pinkie-model-setup__badge--default", title, "默认");
    if (data.membership) el("span", "pinkie-model-setup__badge", title, data.membership.name);
    const points = Number.isFinite(data.points) ? `剩余 ${data.points.toLocaleString("en-US")} 积分` : "";
    el("div", "pinkie-model-setup__provider-meta", copy, [`${data.modelCount || 0} 个模型`, points].filter(Boolean).join(" · "));
    const actions = el("div", "pinkie-model-setup__provider-actions", head);
    if (data.devicePending || data.deviceRemoved) btn("重新登录连接手机", B, actions, openLogin);
    if (Pinkie.profileEditor) btn("编辑资料", `${B} ${B}--small`, actions, openProfile);
    btn("刷新", `${B} ${B}--small`, actions, () => run("正在刷新…", refresh));
    btn("退出登录", `${B} ${B}--small`, actions, () => run("正在退出…", async () => { state.data = await call("logout", {}, 30000); render(); setStatus("已退出登录。", "success"); modelsChanged(); }));
    state.phoneBox = el("div", "pinkie-model-setup__list", state.body);
    renderPhone();
  }
  // ── 会员：设置里的「用量」、整页的四档、输入框上方的提醒（主流 AI 应用的样子） ──
  const dateOf = (ms) => { const d = new Date(ms); return `${d.getMonth() + 1} 月 ${d.getDate()} 日`; };
  const membership = () => (state.data?.loggedIn && !state.data.expired && state.data.membership) || null;
  // 占位状态仅用于兑换界面。权限和用量仍然只看本次核实过的会员。
  function planView() {
    const data = state.data;
    if (!data?.loggedIn || data.expired || !["noPlan", "unavailable"].includes(data.membershipState)) return membership();
    return {plans: [], name: data.membershipState === "noPlan" ? "未开通" : "待刷新", notice: data.message};
  }
  const usageText = (member) => member.notice || (member.usedPercent >= 100 ? "本周用量已用完" : `本周已用 ${member.usedPercent}%`);
  function usageBar(parent, member) {
    if (member.notice) return;
    const bar = el("div", "pinkie-membership__bar", parent);
    bar.setAttribute("role", "progressbar"); bar.setAttribute("aria-label", "本周用量");
    bar.setAttribute("aria-valuemin", "0"); bar.setAttribute("aria-valuemax", "100"); bar.setAttribute("aria-valuenow", String(member.usedPercent));
    el("i", "", bar).style.width = `${Math.min(100, member.usedPercent)}%`;
  }
  // ── 侧栏左下角的账号条，和账号菜单里账号那几行。数据一变就通知重画，不另外轮询。 ──
  function announce() { window.dispatchEvent(new CustomEvent("pinkie:account")); }
  // 还没问到状态时是 null：账号条只显示连接状态，不编账号信息。
  function account() { const d = state.data; return !d ? null : {loggedIn: Boolean(d.loggedIn), expired: Boolean(d.expired), name: String(d.displayName || d.username || ""), avatar: String(d.avatar || ""), accent: String(d.accent || ""), callName: String(d.callName || ""), bio: String(d.bio || ""), member: membership()}; }
  function syncProfile(s) {
    if (!s || !state.data) return;
    if (typeof s.displayName === "string" && s.displayName.trim()) state.data.displayName = s.displayName.trim();
    for (const k of ["avatar", "accent", "callName", "bio"]) if (typeof s[k] === "string") state.data[k] = s[k];
    if (state.body?.isConnected) render(); else renderUsage(); }
  const openProfile = () => Pinkie.profileEditor?.open({onSaved: syncProfile});
  function openLogin() {
    if (typeof Pinkie.accountGate?.openLogin === "function") { Pinkie.accountGate.openLogin(); return; }
    const link = document.querySelector('a[href="/settings/general"], a[href$="/settings/general"]');
    if (link) link.click(); else location.assign("/settings/general" + location.hash);
    setTimeout(() => document.getElementById("pinkie-official-service")?.scrollIntoView({block: "start", behavior: "smooth"}), 600);
  }
  function syncAfterAuth(data) { state.data = data; view = "login"; render(); modelsChanged(); }
  async function logout() {
    state.data = await call("logout", {}, 30000);
    modelsChanged();
    if (state.body?.isConnected) render(); else renderUsage();
  }
  const svg = (body) => `<svg viewBox="0 0 24 24" aria-hidden="true">${body}</svg>`;
  const ICONS = {
    cloud: svg('<path d="M7 18a5 5 0 0 1-.9-9.9A6.5 6.5 0 0 1 18.6 10 4 4 0 0 1 18 18H7Z"></path><path d="M9 13h6"></path>'),
    look: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19 14.5A7 7 0 0 1 9.5 5a7.5 7.5 0 1 0 9.5 9.5Z"></path></svg>',
    plans: svg('<path d="m12 4 2.3 4.9 5.2.6-3.9 3.6 1.1 5.2-4.7-2.7-4.7 2.7 1.1-5.2-3.9-3.6 5.2-.6Z"></path>'),
    login: svg('<circle cx="12" cy="8.5" r="3.5"></circle><path d="M5.5 19c.8-3.4 3.4-5 6.5-5s5.7 1.6 6.5 5"></path>'), profile: svg('<circle cx="12" cy="8.5" r="3.5"></circle><path d="M5.5 19c.8-3.4 3.4-5 6.5-5s5.7 1.6 6.5 5"></path><path d="m17.5 4.5 2 2-3.5 3.5h-2V8l3.5-3.5Z"></path>'),
    settings: svg('<circle cx="12" cy="12" r="3"></circle><path d="M12 3v2.5M12 18.5V21M3 12h2.5M18.5 12H21M5.6 5.6l1.8 1.8M16.6 16.6l1.8 1.8M18.4 5.6l-1.8 1.8M7.4 16.6l-1.8 1.8"></path>'),
    connection: svg('<path d="M5 19v-4M12 19V9M19 19V5"></path>'),
    update: svg('<path d="M20 12a8 8 0 1 1-2.5-5.8M19 3v4h-4"></path>'),
    logout: svg('<path d="M10 4H5v16h5M16 8l4 4-4 4M20 12H9"></path>'),
  };
  // 账号条：头像（右下角是连接状态点）、名字、档位和本周用量。
  function barView(info, label, connection) {
    const trouble = connection === "online" ? "" : label;
    if (!info) return {name: label, line: "", tone: "", initial: ""};
    if (!info.loggedIn) return {name: "登录", line: trouble, tone: "", initial: ""};
    const name = info.name || "已登录", initial = (Array.from(name.trim())[0] || "").toUpperCase(), member = info.member;
    const view = {name, initial, line: trouble, tone: ""};
    if (trouble) return view;
    if (state.data?.devicePending || state.data?.deviceRemoved) return {...view, line: "手机未连接，请重新登录", tone: "warn"};
    if (info.expired) return {...view, line: "请重新登录", tone: "warn"};
    if (!member && planView()?.notice) return {...view, line: planView().name, tone: "warn"};
    if (!member) return {...view, line: label};
    if (member.usedPercent >= 100) return {...view, line: usageText(member), tone: "danger"};
    return {...view, line: `${member.name} · ${usageText(member)}`, tone: member.usedPercent >= 80 ? "warn" : ""};
  }
  function paintBar(button, label, connection) {
    if (!button.querySelector(".pinkie-account__avatar")) {
      button.replaceChildren();
      button.setAttribute("aria-haspopup", "menu");
      button.setAttribute("aria-expanded", "false");
      const avatar = el("span", "pinkie-account__avatar", button);
      avatar.setAttribute("aria-hidden", "true");
      el("span", "pinkie-account__face", avatar);
      el("span", "pinkie-connection-status__dot", avatar);
      const text = el("span", "pinkie-account__text", button);
      el("span", "pinkie-connection-status__label", text);
      el("span", "pinkie-account__line", text);
    }
    const info = account(), view = barView(info, label, connection);
    const set = (selector, value) => { const node = button.querySelector(selector); if (node.textContent !== value) node.textContent = value; return node; };
    set(".pinkie-connection-status__label", view.name);
    const line = set(".pinkie-account__line", view.line);
    line.hidden = !view.line;
    if (line.dataset.tone !== view.tone) line.dataset.tone = view.tone;
    const face = button.querySelector(".pinkie-account__face");
    if (info?.loggedIn && (info.avatar || (info.accent && info.accent !== "rose")) && Pinkie.profileEditor?.paintFace) {
      face.dataset.initial = ""; Pinkie.profileEditor.paintFace(face, {name: view.name, avatar: info.avatar, accent: info.accent, fallbackSvg: ICONS.login});
    } else if (face.dataset.initial !== view.initial || face.dataset.profileStamp || !face.firstChild) {
      delete face.dataset.profileStamp; face.style.removeProperty("background"); face.style.removeProperty("color"); face.dataset.initial = view.initial;
      if (view.initial) face.textContent = view.initial; else face.innerHTML = ICONS.login;
    }
    const spoken = !info ? label : [info.loggedIn ? `账号，${view.name}` : "登录官方服务", view.line].filter(Boolean).join("，");
    if (button.getAttribute("aria-label") !== spoken) button.setAttribute("aria-label", spoken);
  }
  const openSettings = () => {
    const gear = document.querySelector('.sidebar-footer-bar .sidebar-footer-icon[aria-label="设置"]') || document.querySelector('a[href="/settings/general"], a[href$="/settings/general"]');
    if (gear) gear.click(); else location.assign("/settings/general" + location.hash);
  };
  const iconRow = (className, action, label, onClick) => {
    const node = btn("", className, null, onClick);
    node.setAttribute("role", "menuitem"); node.dataset.action = action; node.innerHTML = ICONS[action] || "";
    el("span", "", node, label); return node;
  };

  // ── 账号菜单：点账号条往上弹，只放额度和必要的几项；其余功能都在旁边的「⋯」里。 ──
  let popup = null;
  function closeAccountMenu(restore = false) {
    if (!popup) return;
    const {node, anchor, abort} = popup;
    popup = null;
    abort.abort();
    node.remove();
    anchor.setAttribute("aria-expanded", "false");
    if (restore && anchor.isConnected) anchor.focus({preventScroll: true});
  }
  function fillAccountMenu(node) {
    const focused = node.contains(document.activeElement) ? document.activeElement.dataset.action : "";
    const info = account(), items = [];
    const row = (action, label, onClick) => iconRow("pinkie-account-menu__item", action, label, onClick);
    const leave = (run) => () => { closeAccountMenu(); run(); };
    if (info?.loggedIn) {
      const card = el("div", "pinkie-account__card", null), member = info.member;
      card.setAttribute("role", "none");
      el("strong", "", card, info.name || "已登录");
      if (member) {
        el("span", "", card, `${member.name} · ${usageText(member)}`);
        usageBar(card, member);
        card.lastChild.dataset.tone = member.usedPercent >= 100 ? "danger" : member.usedPercent >= 80 ? "warn" : "";
        if (member.resetsAt) el("span", "", card, `${dateOf(member.resetsAt)}重置`);
      }
      if (!member && state.data.message) el("span", "", card, state.data.message);
      items.push(card); if (Pinkie.profileEditor) items.push(row("profile", "编辑资料", leave(openProfile)));
      if (["dev", "max"].includes(member?.plan)) items.push(row("cloud", "云端对话", leave(() => {
        const link = Object.assign(document.createElement("a"), {href: "https://api.cle0726.cv/cloud/", target: "_blank", rel: "noopener noreferrer"});
        document.body.appendChild(link); link.click(); link.remove();
      })));
      if (state.data?.devicePending || state.data?.deviceRemoved) items.push(row("login", "重新登录连接手机", leave(openLogin)));
      if (planView()) items.push(row("plans", !member ? "使用兑换码" : member.plan === "max" ? "查看档位" : "升级套餐", leave(openPlans)));
    } else if (info) items.push(row("login", "登录", leave(openLogin)));
    items.push(row("settings", "设置", leave(openSettings)));
    const dark = Boolean(window.__pinkieNight?.on);
    const look = row("look", `外观 · ${dark ? "深色" : "浅色"}`, () => {
      if (window.__pinkieNight?.toggle) window.__pinkieNight.toggle(look);
      else document.querySelector(".theme-mode-toggle")?.click();
    });
    items.push(look);
    if (info?.loggedIn) {
      const line = el("div", "pinkie-account-menu__divider", null);
      line.setAttribute("role", "separator");
      items.push(line, row("logout", "退出登录", leave(() => void logout().then(
        () => window.__laolaoSidebar?.toast?.("已退出登录"),
        () => window.__laolaoSidebar?.toast?.("没有退出成功，请稍后再试")))));
    }
    node.replaceChildren(...items);
    if (focused) node.querySelector(`[data-action="${focused}"]`)?.focus();
  }
  function openAccountMenu(anchor, keyboard) {
    if (popup) { const same = popup.anchor === anchor; closeAccountMenu(); if (same) return; }
    const node = el("div", "pinkie-account-menu", null);
    node.setAttribute("role", "menu"); node.setAttribute("aria-label", "账号");
    fillAccountMenu(node); document.body.append(node);
    const rect = anchor.getBoundingClientRect();
    node.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - node.offsetWidth - 8))}px`;
    node.style.bottom = `${Math.max(8, window.innerHeight - rect.top + 6)}px`;
    const abort = new AbortController(), signal = abort.signal;
    popup = {node, anchor, abort};
    anchor.setAttribute("aria-expanded", "true");
    document.addEventListener("pointerdown", (event) => { if (!node.contains(event.target) && !anchor.contains(event.target)) closeAccountMenu(); }, {capture: true, signal});
    window.addEventListener("resize", () => closeAccountMenu(), {signal});
    window.addEventListener("popstate", () => closeAccountMenu(), {signal});
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); closeAccountMenu(true); return; }
      if (event.key === "Tab") { closeAccountMenu(); return; }
      const rows = [...node.querySelectorAll('[role="menuitem"]')], at = rows.indexOf(document.activeElement);
      const to = {ArrowDown: at + 1, ArrowUp: Math.max(0, at) - 1, Home: 0, End: -1}[event.key];
      if (to === undefined) return;
      event.preventDefault();
      rows.at(to % rows.length)?.focus();
    }, {capture: true, signal});
    if (keyboard) node.querySelector('[role="menuitem"]')?.focus();
  }
  // 账号数据或昼夜变了，开着的菜单跟着改字。
  for (const name of ["pinkie:account", "pinkie:night"]) window.addEventListener(name, () => { if (popup) fillAccountMenu(popup.node); });

  // 「⋯」菜单里的连接详情和检查更新（账号菜单不放这些）。
  function menuRow(close) {
    const rows = document.createDocumentFragment();
    let lines = [];
    const more = iconRow("laolao-footer-overflow__item", "connection", "连接详情", () => {
      if (lines.length) { lines.forEach((line) => line.remove()); lines = []; }
      else {
        const shell = document.querySelector("openclaw-app-shell");
        const latency = window.__laolaoUsage?.link?.latency;
        const version = shell?.context?.config?.current?.serverVersion || shell?.context?.gateway?.snapshot?.hello?.server?.version || "暂不可用";
        const cost = document.querySelector(".laolao-usage__chip--cost .laolao-usage__value")?.textContent || "—";
        lines = [`链路延迟：${Number.isFinite(latency) ? `${latency} ms` : "暂不可用"}`, `版本：${version}`, `累计估算：${cost}`].map((text) => {
          const line = el("div", "pinkie-connection-detail", null, text);
          line.setAttribute("role", "none");
          return line;
        });
        more.after(...lines);
      }
      more.setAttribute("aria-expanded", String(lines.length > 0));
    });
    more.setAttribute("aria-expanded", "false");
    rows.append(more);
    // 装好的 App 里「⋯」自带检查更新，这里只在没有时补上。
    if (!document.getElementById("pinkie-manual-update")) {
      rows.append(iconRow("laolao-footer-overflow__item", "update", "检查更新", () => {
        close?.();
        if (!window.__pinkieUpdateDialog?.open()) window.__laolaoSidebar?.toast?.("请到设置中的「关于与更新」检查更新");
      }));
    }
    return rows;
  }
  const reset = Pinkie.resetCard({el, btn, state, call, render, renderPlans, modelsChanged, plainError,
    feedback: () => request("feedback.status", {}, 6000)});
  function renderUsage() {
    announce();
    void reset.offer();
    const card = state.usage;
    if (!card) return;
    const member = planView();
    card.hidden = !member;
    card.querySelector(".pinkie-membership")?.remove();
    if (!member) return;
    const box = el("div", "pinkie-membership", card);
    const head = el("div", "pinkie-membership__head", box);
    el("strong", "pinkie-membership__name", head, member.name);
    btn(member.notice ? "使用兑换码" : "升级", `${B} ${B}--primary`, head, () => openPlans());
    const line = el("div", "pinkie-membership__line", box);
    el("strong", "", line, usageText(member));
    el("span", "", line, [member.resetsAt ? `${dateOf(member.resetsAt)}重置` : "", member.expiresAt ? `${dateOf(member.expiresAt)}到期` : ""].filter(Boolean).join(" · "));
    usageBar(box, member);
  }
  // 官网同款的衬线斜体（Cormorant，OFL 许可）。页面的内容安全策略不让用 data: 字体，所以直接给字节。
  let serif = false;
  function loadSerif() {
    if (serif || typeof FontFace !== "function" || !document.fonts) return;
    serif = true;
    const bytes = Uint8Array.from(atob(CORMORANT), (c) => c.charCodeAt(0));
    const face = new FontFace("PinkieCormorant", bytes, {style: "italic", weight: "500"});
    document.fonts.add(face);
    void face.load().catch(() => {});
  }
  function closePlans() {
    if (!state.plans) return;
    state.plans.remove(); state.plans = null;
    state.opener?.focus?.({preventScroll: true});
  }
  function openPlans() {
    if (!planView()) return;
    state.opener = document.activeElement;
    closePlans();
    loadSerif();
    const layer = el("div", "", null);
    layer.id = "pinkie-plans";
    layer.setAttribute("role", "dialog"); layer.setAttribute("aria-modal", "true"); layer.setAttribute("aria-label", "会员档位");
    layer.addEventListener("click", (event) => { if (event.target === layer) closePlans(); });
    layer.addEventListener("keydown", (event) => { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); closePlans(); } });
    state.plans = layer;
    document.body.append(layer);
    renderPlans();
    layer.querySelector(".pinkie-plans__close")?.focus({preventScroll: true});
  }
  function renderPlans(note = "", tone = "", upgrade = null) {
    const layer = state.plans, member = planView(), {redeemCode, afterRedeem, renderGifts} = reset;
    if (!layer) return;
    if (!member) { closePlans(); return; }
    if (typeof Pinkie.accountGate?.renderPlansSheet === "function") {
      Pinkie.accountGate.renderPlansSheet({
        layer, member, stateData: state.data, note, tone, upgrade, closePlans, usageText, dateOf, usageBar, plainError,
        redeem: redeemCode, onAfterRedeem: afterRedeem, renderGifts,
      });
      return;
    }
    const sheet = el("div", "pinkie-plans__sheet", null);
    const top = el("header", "pinkie-plans__top", sheet);
    const title = el("div", "", top);
    el("span", "pinkie-plans__badge", title, "会员"); el("h2", "", title, member.notice ? "使用兑换码" : "四种档位");
    const used = el("div", "pinkie-plans__used", title);
    el("span", "", used, [usageText(member), member.resetsAt ? `${dateOf(member.resetsAt)}重置` : "", member.expiresAt ? `${member.name} ${dateOf(member.expiresAt)}到期` : ""].filter(Boolean).join(" · "));
    usageBar(used, member);
    btn("✕", "pinkie-plans__close", top, closePlans).setAttribute("aria-label", "关闭");
    const grid = el("ul", "pinkie-plans__grid", sheet);
    const most = Math.max(2, ...member.plans.map((plan) => plan.times));
    let input;
    for (const plan of member.plans) {
      const item = el("li", "", grid);
      const current = plan.id === member.plan;
      if (current) { item.setAttribute("aria-current", "true"); el("span", "pinkie-plans__seal", item, "当前"); }
      el("strong", "pinkie-plans__name", item, plan.name);
      const scale = el("div", "pinkie-plans__scale", item); scale.setAttribute("aria-hidden", "true");
      el("i", "", scale).style.height = `${Math.max(7, Math.round(Math.log(plan.times) / Math.log(most) * 100))}%`;
      const times = el("div", "pinkie-plans__times", item);
      el("b", "", times, `×${plan.times}`); el("small", "", times, plan.id === "free" ? "基础用量" : `免费档的 ${plan.times} 倍用量`);
      const models = el("ul", "pinkie-plans__models", item);
      for (const model of plan.models || []) el("li", "", models, model);
      if (current) el("em", "", item, "当前档位");
      else if (plan.id !== "free") btn("未开放购买，请使用兑换码", "pinkie-plans__buy", item, () => input.focus());
    }
    renderGifts(sheet);
    const form = el("form", "pinkie-plans__redeem", sheet);
    el("span", "pinkie-plans__ticket", form, "兑换码");
    input = el("input", "", form); input.type = "text"; input.autocomplete = "off"; input.spellcheck = false; input.maxLength = 40;
    input.placeholder = "PINKIE-····-····"; input.setAttribute("aria-label", "兑换码");
    el("button", "", form, "兑换").type = "submit";
    const status = el("p", "pinkie-plans__status", sheet, note); status.setAttribute("role", "status"); status.dataset.tone = tone; status.hidden = !note;
    Pinkie.plansSupport?.(sheet, member.payment, el, member.supportAvailable);
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const code = input.value.trim();
      if (!code) { renderPlans("请填写兑换码。", "error"); state.plans.querySelector("input")?.focus(); return; }
      if (state.redeeming) return;
      state.redeeming = true; for (const node of form.elements) node.disabled = true;
      redeemCode(code).then((next) => {
        if (next === null) { for (const node of form.elements) node.disabled = false; input.focus(); return; }
        afterRedeem(next, null, true);
      }, (error) => { renderPlans(plainError(error), "error"); const f = state.plans?.querySelector("input"); if (f) { f.value = code; f.focus(); } }).finally(() => { state.redeeming = false; });
    });
    layer.replaceChildren(sheet);
  }
  // 用到八成或用完，在输入框上方提一下；点进去就是档位页。
  function placeNotice() {
    const member = membership();
    const show = Boolean(member && member.usedPercent >= 80);
    const composer = document.querySelector(".agent-chat__input");
    let notice = document.getElementById("pinkie-usage-notice");
    if (!show || !composer?.parentElement) { notice?.remove(); return; }
    if (!notice) {
      notice = btn("", "", null, openPlans);
      notice.id = "pinkie-usage-notice";
    }
    const text = `${usageText(member)} · 查看档位`;
    if (notice.textContent !== text) notice.textContent = text;
    notice.dataset.full = String(member.usedPercent >= 100);
    if (notice.nextElementSibling !== composer) composer.parentElement.insertBefore(notice, composer);
  }
  // 没开过设置页也要知道档位和用量：两分钟问一次，提醒的位置几秒补一次。
  let asked = 0;
  async function watchUsage() {
    if (ready() && document.visibilityState !== "hidden" && !state.busy && Date.now() - asked > 120000) {
      asked = Date.now();
      const before = state.data;
      const next = await call("status").catch(() => null);
      if (next && before === state.data && !state.busy && !reset.isBusy()) {
        state.data = next;
        if (before?.membershipState !== next.membershipState || before?.expired !== next.expired || before?.loggedIn !== next.loggedIn) render();
        else renderUsage();
        if (state.plans && !state.plans.querySelector("input")?.value) renderPlans();
      }
    }
    placeNotice();
    void reset.offer();
    setTimeout(watchUsage, 4000);
  }
  const CORMORANT = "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";
  const PHONE_STATE = {
    connecting: "正在连接…", offline: "网络断开，正在重连…",
    removed: "这台电脑已被下线，请退出后重新登录", replaced: "同一个登录在另一台电脑上使用中",
  };
  function phoneRow(title, meta) {
    const head = el("div", "pinkie-model-setup__provider-head", el("div", "pinkie-model-setup__provider", state.phoneBox));
    const copy = el("div", "pinkie-model-setup__provider-copy", head);
    el("div", "pinkie-model-setup__provider-title", copy, title);
    if (meta) el("div", "pinkie-model-setup__provider-meta", copy, meta);
    return el("div", "pinkie-model-setup__provider-actions", head);
  }
  function toggle(parent, label, on, save) {
    const node = btn("", "pinkie-user-settings__switch", parent, () => run("正在保存…", async () => {
      await save(!on);
      renderPhone(); setStatus("");
    }));
    node.setAttribute("role", "switch"); node.setAttribute("aria-label", label); node.setAttribute("aria-checked", String(on));
    el("span", "pinkie-user-settings__switch-knob", node);
  }
  const phoneSwitch = (parent, label, on, change) => toggle(parent, label, on, async next => { state.phone = await request("phone.set", change(next)); });
  function renderPhone() {
    const phone = state.phone, box = state.phoneBox;
    if (!box?.isConnected) return;
    box.replaceChildren();
    if (state.trust) toggle(phoneRow("完全授权"), "完全授权", state.trust.full, async full => { state.trust = await request("trust.set", {full}); });
    if (!phone?.available) return;
    const online = phone.phones ? `已连上 ${phone.phones} 台手机` : "手机登录同一个账号就能用";
    phoneSwitch(phoneRow("手机连接", phone.enabled ? PHONE_STATE[phone.state] || online : ""), "手机连接", phone.enabled, enabled => ({enabled}));
    if (!phone.enabled) return;
    phoneSwitch(phoneRow("手机上看画面和接管"), "手机上看画面和接管", phone.screen, screen => ({screen}));
    if (state.briefing) {
      const b = state.briefing;
      const times = b.enabled ? `每天 ${[b.morning, b.evening].filter(Boolean).join(" · ")}` : "";
      toggle(phoneRow("每日早晚报", times), "每日早晚报", b.enabled, async enabled => { state.briefing = await request("briefing.set", {enabled}); });
    }
  }
  // 卡片还在页面上时跟着更新：手机连上没有。
  async function followPhone() {
    clearTimeout(state.timer);
    if (!state.phoneBox?.isConnected) return;
    if (!state.busy && document.visibilityState !== "hidden") {
      const [next, trust, briefing] = await Promise.all([
        request("phone.status").catch(() => null),
        request("trust.status").catch(() => null),
        request("briefing.status").catch(() => null),
      ]);
      let dirty = false;
      if (trust && !state.busy && trust.full !== state.trust?.full) { state.trust = trust; dirty = true; }
      if (briefing && !state.busy && JSON.stringify(briefing) !== JSON.stringify(state.briefing)) { state.briefing = briefing; dirty = true; }
      if (next && !state.busy && JSON.stringify(next) !== JSON.stringify(state.phone)) { state.phone = next; dirty = true; }
      if (dirty) renderPhone();
    }
    state.timer = setTimeout(followPhone, 4000);
  }
  function render() {
    renderUsage();
    placeNotice();
    if (!state.body) return;
    state.body.replaceChildren();
    if (state.data?.loggedIn && !state.data.expired) { renderAccount(); void followPhone(); }
    else { state.phone = null; renderLogin(); }
    if (state.data?.membership?.usedPercent >= 100) setStatus("本周用量已用完。", "error");
    else if (state.data?.points === 0) setStatus("积分已用完。", "error");
    else setStatus(state.data?.message || "", state.data?.message ? "error" : "");
  }

  async function refresh() {
    state.data = await call("status");
    render();
  }

  function mount(parent, before = null) {
    const usage = el("section", "pinkie-user-settings__card", null);
    usage.id = "pinkie-usage-card"; usage.hidden = true;
    parent.insertBefore(usage, before);
    const usageHeader = el("header", "pinkie-user-settings__card-header", usage);
    Pinkie.pageTools?.putIcon(el("span", "pinkie-user-settings__icon", usageHeader), "network");
    el("h3", "pinkie-user-settings__card-title", usageHeader, "用量");
    state.usage = usage;
    const card = el("section", "pinkie-user-settings__card", null);
    card.id = "pinkie-official-service";
    parent.insertBefore(card, before);
    const header = el("header", "pinkie-user-settings__card-header", card);
    Pinkie.pageTools?.putIcon(el("span", "pinkie-user-settings__icon", header), "network");
    el("h3", "pinkie-user-settings__card-title", header, "官方服务");
    state.body = el("div", "pinkie-model-setup__list", card);
    state.status = el("p", "pinkie-user-settings__status pinkie-model-setup__status", card);
    state.status.hidden = true;
    let tries = 0;
    const start = () => {
      if (!card.isConnected && tries > 0) return;
      if (ready()) void refresh().catch((error) => { render(); setStatus(plainError(error), "error"); });
      else if (++tries < 60) setTimeout(start, 500);
    };
    start();
    return card;
  }

  Pinkie.official = Object.freeze({mount, refresh, loadSerif, syncAfterAuth, syncProfile, openProfile, support: () => call("support")});
  Pinkie.membership = Object.freeze({current: membership, openPlans, paintBar, barClick: openAccountMenu, menuRow});
  void watchUsage();
})();
