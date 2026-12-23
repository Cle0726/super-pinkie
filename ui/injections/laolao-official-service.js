/* 设置里的「官方服务」卡片：用中转站账号登录，不用自己填密钥。
 * 登录后还有「手机连接」：开关、配对二维码、手机能不能看画面。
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
  const state = {body: null, status: null, data: null, busy: false, phone: null, phoneBox: null, pairing: null};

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

  function renderLogin() {
    const form = el("form", "pinkie-model-setup__wizard", state.body);
    const field = (label, type, autocomplete, value = "") => {
      const wrap = el("label", "pinkie-model-setup__field", form);
      el("span", "", wrap, label);
      const input = el("input", "pinkie-model-setup__input", wrap);
      input.type = type; input.autocomplete = autocomplete; input.spellcheck = false; input.value = value;
      return input;
    };
    const username = field("账号", "text", "username", state.data?.username || "");
    const password = field("密码", "password", "current-password");
    const actions = el("div", "pinkie-user-settings__actions", form);
    el("button", `${B} ${B}--primary`, actions, "登录").type = "submit";
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      if (!username.value.trim() || !password.value) {
        setStatus("请填写账号和密码。", "error");
        (username.value.trim() ? password : username).focus();
        return;
      }
      void run("正在登录…", async () => {
        try { state.data = await call("login", {username: username.value, password: password.value}, 60000); }
        finally { password.value = ""; }
        render();
        if (!state.data?.expired) setStatus("已登录。", "success");
        modelsChanged();
      });
    });
  }

  function renderAccount() {
    const data = state.data;
    const item = el("div", "pinkie-model-setup__provider", state.body);
    const head = el("div", "pinkie-model-setup__provider-head", item);
    const copy = el("div", "pinkie-model-setup__provider-copy", head);
    const title = el("div", "pinkie-model-setup__provider-title", copy, data.username || "已登录");
    if (data.isDefault) el("span", "pinkie-model-setup__badge pinkie-model-setup__badge--default", title, "默认");
    const points = Number.isFinite(data.points) ? `剩余 ${data.points.toLocaleString("en-US")} 积分` : "";
    el("div", "pinkie-model-setup__provider-meta", copy, [`${data.modelCount || 0} 个模型`, points].filter(Boolean).join(" · "));
    const actions = el("div", "pinkie-model-setup__provider-actions", head);
    btn("刷新", `${B} ${B}--small`, actions, () => run("正在刷新…", refresh));
    btn("退出登录", `${B} ${B}--small`, actions, () => run("正在退出…", async () => {
      state.data = await call("logout", {}, 30000);
      render();
      setStatus("已退出登录。", "success");
      modelsChanged();
    }));
    state.phoneBox = el("div", "pinkie-model-setup__list", state.body);
    renderPhone();
  }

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
  function phoneSwitch(parent, label, on, change) {
    const node = btn("", "pinkie-user-settings__switch", parent, () => run("正在保存…", async () => {
      state.phone = await request("phone.set", change(!on));
      if (!state.phone.enabled) state.pairing = null;
      renderPhone(); setStatus("");
    }));
    node.setAttribute("role", "switch"); node.setAttribute("aria-label", label); node.setAttribute("aria-checked", String(on));
    el("span", "pinkie-user-settings__switch-knob", node);
  }
  function renderPhone() {
    const phone = state.phone, box = state.phoneBox;
    if (!box?.isConnected) return;
    box.replaceChildren();
    if (!phone?.available) return;
    const online = phone.phones ? `已连上 ${phone.phones} 台手机` : "等手机连接";
    phoneSwitch(phoneRow("手机连接", phone.enabled ? PHONE_STATE[phone.state] || online : ""), "手机连接", phone.enabled, enabled => ({enabled}));
    if (!phone.enabled) return;
    phoneSwitch(phoneRow("手机上看画面和接管"), "手机上看画面和接管", phone.screen, screen => ({screen}));
    const actions = phoneRow("配对新手机", state.pairing ? "10 分钟内有效，只能用一次" : "");
    btn(state.pairing ? "收起" : "显示二维码", `${B} ${B}--small`, actions, () => {
      if (state.pairing) { state.pairing = null; renderPhone(); return; }
      void run("正在生成…", async () => {
        state.pairing = {...await request("phone.pair", {}, 30000), before: state.phone.phones};
        renderPhone(); setStatus("");
      });
    });
    if (!state.pairing) return;
    const item = el("div", "pinkie-model-setup__provider", box);
    item.style.cssText = "display:flex;flex-direction:column;align-items:center;gap:12px";
    // 底一直是白的，夜间也扫得出来。
    if (state.pairing.qr) { const image = el("img", "", item); image.style.cssText = "width:220px;max-width:100%;padding:8px;box-sizing:border-box;border-radius:12px;background:#fff"; image.src = state.pairing.qr; image.alt = "配对二维码"; }
    btn("复制配对码", `${B} ${B}--small`, item, async (event) => {
      const node = event.currentTarget;
      try { await navigator.clipboard.writeText(state.pairing.code); node.textContent = "已复制"; } catch { node.textContent = "复制不了，请扫码"; }
    });
  }
  // 卡片还在页面上时跟着更新：连上没有、配对好了没有。
  async function followPhone() {
    clearTimeout(state.timer);
    if (!state.phoneBox?.isConnected) return;
    if (!state.busy && document.visibilityState !== "hidden") {
      const next = await request("phone.status").catch(() => null);
      if (next && !state.busy) {
        const paired = state.pairing && (next.phones > state.pairing.before || Date.now() > state.pairing.expiresAt);
        if (paired) state.pairing = null;
        if (paired || JSON.stringify(next) !== JSON.stringify(state.phone)) { state.phone = next; renderPhone(); }
      }
    }
    state.timer = setTimeout(followPhone, 4000);
  }

  function render() {
    if (!state.body) return;
    state.body.replaceChildren();
    if (state.data?.loggedIn && !state.data.expired) { renderAccount(); void followPhone(); }
    else { state.phone = state.pairing = null; renderLogin(); }
    if (state.data?.points === 0) setStatus("积分已用完。", "error");
    else setStatus(state.data?.message || "", state.data?.message ? "error" : "");
  }

  async function refresh() {
    state.data = await call("status");
    render();
  }

  function mount(parent, before = null) {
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

  Pinkie.official = Object.freeze({mount, refresh});
})();
