/* 选模型页按用途分类：对话 / 图片生成 / 视频生成 / 语音 / 音乐 / 检索审核。
   只按模型 ID 和显示名归类，只决定列表怎么排，不改任何模型走哪条路。
   分类栏由 laolao-model-picker.js 的 syncCatalogSurface 调 render 画出来。 */
(() => {
  "use strict";
  const Pinkie = window.Pinkie = window.Pinkie || {};
  if (Pinkie.modelKinds) return;

  // 词的两头要是分隔符或数字，免得把 "video" 认进别的单词里（veo3、wan2.2-t2v 这类也能认出）。
  const word = (list) => new RegExp(`(?:^|[-_.:@/\\s])(?:${list})(?=$|[-_.:@/\\s\\d])`, "i");
  // 顺序就是优先级：先认检索类和「视频」字样，再认图片，最后认厂商的视频型号名（kling-image 仍算图片）。
  const RULES = [
    ["other", word("embed|embedding|embeddings|rerank|reranker|moderation|ocr"), /向量|重排|审核/],
    ["video", word("video|videos|t2v|i2v|text2video|image2video|veo|sora"), /视频/],
    ["image", word("image|images|img|imagine|imagen|dall-?e|flux|sd|sdxl|stable-diffusion|seedream|seededit|midjourney|mj|ideogram|recraft|cogview|kolors|jimeng|nano-banana|t2i|text2image"), /生图|绘图|画图|图片|图像/],
    ["video", word("kling|seedance|vidu|hailuo|runway|pika|pixverse|ltx|cogvideox?"), null],
    ["voice", word("tts|stt|asr|speech|voice|audio|whisper|transcribe|realtime|cosyvoice|sovits"), /语音|配音/],
    ["music", word("music|suno|udio|lyria"), /音乐|作曲/],
  ];
  const ORDER = ["chat", "image", "video", "voice", "music", "other"];
  const LABELS = {chat: "对话", image: "图片生成", video: "视频生成", voice: "语音", music: "音乐", other: "检索审核"};
  const NOTE = "按模型名归类。选中后仍是拿它对话，这类模型不一定能直接聊。";

  /* ref 是 `服务商/模型 ID`，服务商名不参与判断。认不出的一律当对话模型。 */
  function of(ref, name = "") {
    const text = String(ref || ""), id = text.slice(text.indexOf("/") + 1);
    for (const [kind, pattern, named] of RULES) if (pattern.test(id) || named?.test(String(name))) return kind;
    return "chat";
  }

  // 有单独的名称节点就只认名称，免得把行里的附注（能力、提示）当成模型名。
  const rowKind = (row) => of(row.getAttribute("data-chat-model-option"),
    row.querySelector?.(".chat-controls__model-option-title")?.textContent || row.textContent);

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
    const kinds = new Map(rows.map((row) => [row, rowKind(row)]));
    const present = ORDER.filter((kind) => [...kinds.values()].includes(kind));
    if (!present.some((kind) => kind !== "chat")) {
      state.kindBar?.remove();
      state.kindNote?.remove();
      state.kindBar = state.kindNote = null;
      state.kind = "";
      return () => true;
    }
    if (!present.includes(state.kind)) {
      // 打开时停在当前模型那一类。
      const selected = rows.find((row) => row.getAttribute("aria-selected") === "true");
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
    if (state.kind === "chat" || query) { // 搜索结果跨分类，分类说明这时不适用
      state.kindNote?.remove();
      state.kindNote = null;
    } else if (!state.kindNote?.isConnected) {
      state.kindNote = document.createElement("div");
      state.kindNote.className = "pinkie-model-kind-note";
      state.kindNote.textContent = NOTE;
      menu.insertBefore(state.kindNote, state.kindBar.nextSibling);
    }
    return (row) => Boolean(query) || kinds.get(row) === state.kind;
  }

  Pinkie.modelKinds = Object.freeze({of, label: (kind) => LABELS[kind] || "", render});
})();
