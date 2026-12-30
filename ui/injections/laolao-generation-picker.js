// 选模型与设置共享生成目录和勾选状态。用途判断在 laolao-model-kinds.js。
(() => {
  "use strict";
  const Pinkie = window.Pinkie;
  if (!Pinkie?.modelKinds || Pinkie.modelKinds.render) return;
  const {of, chat, chatRow} = Pinkie.modelKinds;
  const ORDER = ["chat", "image", "video", "voice", "music", "other"];
  const LABELS = {chat: "对话", image: "图片生成", video: "视频生成", voice: "语音", music: "音乐", other: "检索审核"};
  function drawBar(bar, present, choose) {
    const fragment = document.createDocumentFragment();
    for (const kind of present) {
      const tab = document.createElement("button");
      tab.type = "button";
      tab.className = "pinkie-model-filter";
      tab.dataset.pinkieModelKind = kind;
      tab.textContent = LABELS[kind];
      tab.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        choose(kind);
      });
      tab.addEventListener("keydown", (event) => {
        const step = {ArrowLeft: -1, ArrowRight: 1}[event.key];
        if (!step) return;
        event.preventDefault();
        event.stopPropagation();
        const tabs = [...bar.querySelectorAll("[data-pinkie-model-kind]")];
        const next = tabs[(tabs.indexOf(tab) + step + tabs.length) % tabs.length];
        next.focus({preventScroll: true});
        next.click();
      });
      fragment.append(tab);
    }
    bar.replaceChildren(fragment);
  }

  /* 画分类栏，返回「这一行在不在当前分类」。列表里只有对话模型时什么都不画、全部放行。
     搜索框有字时不分类，整份目录一起搜。state 是选模型页自己的那份，分类记在 state.kind。 */
  function render({menu, before, rows, state, query, redraw}) {
    const kinds = new Map(rows.map(row => [row, row.dataset.pinkieGeneration || (chatRow(row) ? "chat" : "")]));
    const eligible = row => Boolean(kinds.get(row));
    const present = ORDER.filter((kind) => [...kinds.values()].includes(kind));
    if (!present.some((kind) => kind !== "chat")) {
      state.kindBar?.remove();
      state.kindBar = null;
      state.kind = "";
      return eligible;
    }
    if (!present.includes(state.kind)) {
      // 打开时停在当前模型那一类。
      const selected = rows.find((row) => kinds.get(row) === "chat" && row.getAttribute("aria-selected") === "true");
      state.kind = kinds.get(selected) || present[0];
      if (state.kind !== "chat") state.brand = "all";
    }
    if (!state.kindBar?.isConnected) {
      state.kindBar = document.createElement("div");
      state.kindBar.className = "pinkie-model-filters pinkie-model-kinds";
      state.kindBar.setAttribute("role", "group");
      state.kindBar.setAttribute("aria-label", "按用途分类");
      state.kindSignature = "";
      menu.insertBefore(state.kindBar, before);
    }
    if (state.kindSignature !== present.join("|")) {
      state.kindSignature = present.join("|");
      drawBar(state.kindBar, present, (kind) => {
        state.kind = kind;
        // 「常用模型」是最近聊天用过的，别的分类里几乎是空的，所以直接列全部。
        state.brand = kind === "chat" ? "common" : "all";
        redraw();
      });
    }
    for (const tab of state.kindBar.querySelectorAll("[data-pinkie-model-kind]")) {
      const active = String(tab.dataset.pinkieModelKind === state.kind);
      if (tab.getAttribute("aria-pressed") !== active) tab.setAttribute("aria-pressed", active);
    }
    return (row) => eligible(row) && (Boolean(query) || kinds.get(row) === state.kind);
  }


  const fields = {image: "imageGenerationModel", video: "videoGenerationModel", voice: "voiceModel"};
  const ref = m => m.provider + "/" + m.id;
  const selected = new Map();
  let revision = 0, account = 0;
  window.addEventListener?.("pinkie:models-changed", () => { selected.clear(); revision++; account++; });

  async function load(rpc, metadata) {
    const version = revision, owner = account;
    const [catalog, extra] = await Promise.all([metadata, Promise.resolve().then(() =>
      rpc("pinkie.models.generation", {}, 10000)).catch(() => null)]);
    const allowed = Array.isArray(extra?.officialChat) ? new Set(extra.officialChat) : null;
    const models = (Array.isArray(catalog?.models) ? catalog.models : []).filter(m =>
      m?.id && m.provider && m.available !== false && chat(m) &&
      (m.provider !== "official" || !allowed || allowed.has(m.id)));
    if (owner !== account) return {models: []};
    if (version === revision && Array.isArray(extra?.models)) selected.clear();
    for (const m of Array.isArray(extra?.models) ? extra.models : []) {
      if (!m?.id || !m.provider || m.available === false || !Object.hasOwn(fields, m.kind)) continue;
      models.push({...m, generationKind: m.kind});
      if (version === revision && m.selected) selected.set(m.kind, ref(m));
    }
    return {models};
  }

  function checked(kind, value) { return selected.get(kind) === value; }
  function mark(row) {
    const kind = row.dataset.pinkieGeneration;
    if (!kind) return;
    const on = String(checked(kind, row.dataset.chatModelOption));
    if (row.getAttribute("aria-pressed") !== on) row.setAttribute("aria-pressed", on);
  }

  let saving = Promise.resolve();
  function choose(model, kind) {
    const version = account;
    saving = saving.then(async () => {
      if (version !== account) return;
      const result = await window.__laolaoSidebar.gwRequest("pinkie.models.setGeneration", {model}, 15000);
      if (version !== account) return;
      if (result?.model !== model || result.kind !== kind) throw Error();
      selected.set(kind, model);
      revision++;
      document.querySelectorAll("[data-pinkie-generation]").forEach(mark);
      window.dispatchEvent(new CustomEvent("pinkie:generation-changed", {detail: {model, kind}}));
    }).catch(() => window.__laolaoToast?.("没能切换生成模型，请刷新后再试。"));
    return saving;
  }

  function handle(row, event) {
    const kind = row.dataset?.pinkieGeneration;
    if (!kind && chatRow(row)) return false;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (kind && !row.disabled) void choose(row.dataset.chatModelOption, kind);
    return true;
  }

  // Group headings live beside the options, so the native buttons keep their
  // keyboard behavior, accessible names and complete provider/model routes.
  function headings(rows, state, query, groupOf) {
    const groups = new Map();
    if (!query && state.brand === "official" && (!state.kind || state.kind === "chat")) {
      for (const row of rows) {
        if (row.hidden) continue;
        const group = groupOf(row);
        if (!groups.has(group)) groups.set(group, row);
      }
    }
    const first = groups.values().next().value;
    const signature = [...groups.keys()].join("|");
    if (state.headingsKey === signature && state.firstGroup === first) return;
    state.headingsKey = signature;
    state.firstGroup = first;
    for (const node of state.headings || []) node.remove();
    state.headings = [];
    if (groups.size < 2) return;
    for (const [label, row] of groups) {
      const heading = document.createElement("div");
      heading.className = "pinkie-model-maker";
      heading.textContent = label;
      heading.style.order = row.style.getPropertyValue("--pinkie-model-order");
      row.parentElement.insertBefore(heading, row);
      state.headings.push(heading);
    }
  }

  Pinkie.modelKinds = Object.freeze({of, chat, chatRow, load, mark, checked, choose, handle, render, headings,
    label: kind => LABELS[kind] || ""});
})();
