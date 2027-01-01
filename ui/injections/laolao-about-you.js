/* 设置里的「记住的你」卡片：称呼、语气、习惯、别再问，做东西的喜好和满意的样子。能看、改、删、撤销、关掉。
 * 后端：services/mode-architecture/about-you-sync.mjs（pinkie.about.*）。样式沿用设置卡片，自己的几条在 laolao-about-you.css。 */
(() => {
  "use strict";
  const Pinkie = window.Pinkie = window.Pinkie || {};
  if (Pinkie.about) return;
  const B = "pinkie-user-settings__button";
  const GROUPS = [["name", "称呼"], ["tone", "语气"], ["habit", "习惯"], ["dontask", "别再问"], ["like", "做东西的喜好"], ["sample", "满意的样子"]];
  const WHERE = {
    synced: "已同步",
    member: "仅本机", partly: "已同步 · 做东西的喜好仅本机",
    offline: "离线 · 待同步",
    unavailable: "同步不可用",
  };
  const el = (tag, className, parent, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = String(text);
    if (parent) parent.appendChild(node);
    return node;
  };
  const btn = (label, parent, onClick, name) => {
    const node = el("button", `${B} ${B}--small`, parent, label);
    node.type = "button";
    if (name) node.setAttribute("aria-label", name);
    node.addEventListener("click", onClick);
    return node;
  };
  const state = {card: null, body: null, status: null, data: null, busy: false, editing: "", clearing: false, seen: null, stamp: 0};
  const request = (method, params = {}) => {
    const send = window.__laolaoSidebar?.gwRequest;
    return send ? window.__laolaoSidebar.gwRequest(`pinkie.about.${method}`, params, 20000) : Promise.reject(new Error("还没连上碧琪"));
  };

  function say(text, tone = "") {
    if (!state.status) return;
    state.status.textContent = text;
    state.status.dataset.tone = tone;
    state.status.hidden = !text;
  }

  // 读不到（旧版网关、还没连上）就整张卡片不露面，不摆一张空壳。
  function take(data) {
    if (!data || !Array.isArray(data.items)) return false;
    state.data = data;
    state.card.hidden = false;
    render();
    return true;
  }
  async function refresh() {
    if (!state.card || state.busy || state.editing) return false;
    const stamp = state.stamp;
    try {
      const data = await request("get");
      // 等回应的工夫用户动过手：这份是旧的，不盖上去。
      return stamp === state.stamp && !state.editing && !state.busy && take(data);
    } catch { return false; }
  }
  async function act(method, params, done) {
    if (state.busy) return;
    state.busy = true;
    state.stamp += 1;
    for (const node of state.card.querySelectorAll("button, input")) node.disabled = true;
    try {
      const data = await request(method, params);
      state.editing = ""; state.clearing = false; state.busy = false;
      take(data);
      say(done || "", done ? "success" : "");
    } catch (error) {
      state.busy = false;
      for (const node of state.card.querySelectorAll("button, input")) node.disabled = false;
      const text = String(error?.message || "");
      say(/[㐀-鿿]/.test(text) ? text.replace(/^Error:\s*/, "") : "没有改成，请稍后再试。", "error");
    }
  }

  function editor(row, item) {
    const form = el("form", "pinkie-about__edit", row);
    const input = el("input", "pinkie-model-setup__input", form);
    input.type = "text"; input.maxLength = 80; input.value = item.text; input.setAttribute("aria-label", "修改这一条");
    const actions = el("div", "pinkie-about__actions", form);
    const save = el("button", `${B} ${B}--small`, actions, "保存");
    save.type = "submit";
    const cancel = () => { state.editing = ""; render(); say(""); };
    btn("取消", actions, cancel);
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      if (!input.value.trim()) return say("内容不能为空。", "error");
      void act("save", {id: item.id, kind: item.kind, text: input.value}, "改好了。");
    });
    form.addEventListener("keydown", (event) => { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); cancel(); } });
    queueMicrotask(() => { input.focus({preventScroll: true}); input.select(); });
  }

  function line(list, item) {
    const row = el("li", "pinkie-about__item", list);
    if (state.editing === item.id) return editor(row, item);
    const copy = el("div", "pinkie-about__text", row);
    el("span", "", copy, item.scene ? `${item.scene} · ${item.text}` : item.text);
    if (!item.said) el("span", "pinkie-model-setup__badge", copy, "猜的"); else if (item.look) el("span", "pinkie-user-settings__hint", copy, item.look.slice(0, 5).join("；"));
    const actions = el("div", "pinkie-about__actions", row);
    if (!item.look) btn("改", actions, () => { state.editing = item.id; state.clearing = false; render(); say(""); }, `修改：${item.text}`);
    btn("删", actions, () => act("forget", {id: item.id}, item.look ? "已删掉。" : "已删掉，以后不会再自己记回来。"), `删掉：${item.text}`);
  }

  function render() {
    const data = state.data;
    state.body.replaceChildren();

    const top = el("div", "pinkie-user-settings__row", state.body);
    const copy = el("div", "pinkie-user-settings__row-copy", top);
    el("span", "pinkie-user-settings__row-title", copy, "记住这些");
    el("span", "pinkie-user-settings__hint", copy, !data.on ? "已关闭" : !data.loggedIn ? "仅本机" : WHERE[data.sync] || "仅本机");
    const toggle = el("button", "pinkie-user-settings__switch", el("div", "pinkie-user-settings__row-control", top));
    toggle.type = "button";
    toggle.setAttribute("role", "switch");
    toggle.setAttribute("aria-label", "记住这些");
    toggle.setAttribute("aria-checked", String(data.on));
    el("span", "pinkie-user-settings__switch-knob", toggle);
    toggle.addEventListener("click", () => act("set", {on: !data.on}));

    if (data.loggedIn) {
      const cloud = el("div", "pinkie-user-settings__row", state.body);
      const label = "跨设备同步与云端整理";
      el("span", "pinkie-user-settings__row-title", cloud, label);
      const control = toggle.cloneNode(true);
      control.setAttribute("aria-label", label);
      control.setAttribute("aria-checked", String(data.cloud === true));
      control.addEventListener("click", () => act("cloud", {on: !data.cloud}));
      el("div", "pinkie-user-settings__row-control", cloud).append(control);
    }
    if (!data.items.length) {
      el("p", "pinkie-about__empty", state.body, "暂无记录");
    }
    for (const [kind, title] of GROUPS) {
      const items = data.items.filter((item) => item.kind === kind);
      if (!items.length) continue;
      const group = el("section", "pinkie-about__group", state.body);
      el("h4", "pinkie-about__heading", group, title);
      const list = el("ul", "pinkie-about__list", group);
      for (const item of items) line(list, item);
    }

    if (!data.items.length && !data.canUndo) return;
    const foot = el("div", "pinkie-about__foot", state.body);
    if (data.canUndo) btn("撤销上一步", foot, () => act("undo", {}, "撤销了上一步。"));
    if (!data.items.length) return;
    if (!state.clearing) btn("全部清空", foot, () => { state.clearing = true; render(); say(""); });
    else {
      el("span", "pinkie-about__ask", foot, "清空后不能撤销。");
      btn("确定清空", foot, () => act("clear", {confirm: "CLEAR_ABOUT_YOU"}, "已清空。"));
      btn("不清了", foot, () => { state.clearing = false; render(); });
    }
  }

  function mount(parent) {
    state.seen?.disconnect();
    const card = el("section", "pinkie-user-settings__card pinkie-about", parent);
    card.id = "pinkie-about-you";
    card.hidden = true;
    const header = el("header", "pinkie-user-settings__card-header", card);
    Pinkie.pageTools?.putIcon(el("span", "pinkie-user-settings__icon", header), "about");
    el("h3", "pinkie-user-settings__card-title", header, "记住的你");
    const body = el("div", "pinkie-about__body", card);
    const status = el("p", "pinkie-user-settings__status pinkie-about__status", card);
    status.hidden = true;
    status.setAttribute("aria-live", "polite");
    Object.assign(state, {card, body, status, data: null, busy: false, editing: "", clearing: false});
    let tries = 0;
    const start = () => {
      if (!card.isConnected && tries > 0) return;
      void refresh().then((shown) => { if (!shown && ++tries < 20) setTimeout(start, 1500); });
    };
    start();
    // 设置页开着不动时，对话里刚记下的东西，下次滚到这张卡片时再读一次。
    state.seen = new IntersectionObserver((entries) => { if (entries.some((entry) => entry.isIntersecting) && state.data) void refresh(); });
    state.seen.observe(card);
    return card;
  }

  // 登录、退出、换账号后重读。
  window.addEventListener("pinkie:models-changed", () => { void refresh(); });
  // 网关连得慢时上面的重试可能已经停了，连上了再读一次。
  window.addEventListener("pinkie:sidebar-gateway-ready", () => { void refresh(); });
  Pinkie.about = Object.freeze({mount, refresh});
})();
