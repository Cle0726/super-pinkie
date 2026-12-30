// 只有网关确认能生成的模型才有 generationKind，原生聊天目录里的媒体行不能直接使用。
(() => {
  "use strict";
  const Pinkie = window.Pinkie = window.Pinkie || {};
  if (Pinkie.modelKinds) return;

  const word = (list) => new RegExp(`(?:^|[-_.:@/\\s])(?:${list})(?=$|[-_.:@/\\s\\d])`, "i");
  // 顺序就是优先级：先认检索类和「视频」字样，再认图片，最后认厂商的视频型号名（kling-image 仍算图片）。
  const RULES = [
    ["other", word("embed|embedding|embeddings|rerank|reranker|moderation|ocr"), /向量|重排|审核/],
    ["video", word("video|videos|t2v|i2v|text2video|image2video|veo|sora"), /视频/],
    ["image", word("image|images|img|imagine|imagen|dall-?e|flux|sd|sdxl|stable-diffusion|seedream|seededit|midjourney|mj|ideogram|recraft|cogview|kolors|jimeng|nano-banana|t2i|text2image"), /生图|绘图|画图|图片|图像/],
    ["video", word("kling|seedance|vidu|hailuo|runway|pika|pixverse|ltx|cogvideox?"), null],
    ["voice", word("tts|stt|asr|speech|voice|audio|whisper|transcribe|realtime|cosyvoice|sovits"), /语音|配音/],
    ["music", word("music|suno|udio|lyria"), /音乐|作曲/],
    ["video", word("flow|cue|muse"), null],
  ];
  /* ref 是 `服务商/模型 ID`，服务商名不参与判断。认不出的一律当对话模型。 */
  function of(ref, name = "") {
    const text = String(ref || ""), id = text.slice(text.indexOf("/") + 1);
    for (const [kind, pattern, named] of RULES) if (pattern.test(id) || pattern.test(name) || named?.test(String(name))) return kind;
    return "chat";
  }

  const chat = (model) => of(`${model.provider}/${model.id}`, model.name) === "chat";
  const chatRow = (row) => of(row.getAttribute?.("data-chat-model-option"),
    row.querySelector?.(".chat-controls__model-option-title")?.textContent
      || row.querySelector?.(".chat-controls__model-option-name")?.textContent
      || (row.dataset.pinkieSources ? row.textContent : "")) === "chat";
  Pinkie.modelKinds = Object.freeze({of, chat, chatRow});
})();
