// Shared visible web conversations. The native adapter owns the page and
// validates its origin again immediately before each edit, upload and click.
(() => {
  "use strict";
  // The web GPT needs the actual user request, not a tiny title-sized snippet,
  // in order to choose which project files to read. This stays well below a
  // browser message limit and never enters the local model context verbatim.
  const truncateUtf8 = (value, maxBytes = 2_600, collapse = true) => {
    const source = (collapse ? String(value || "").replace(/\s+/g, " ") : String(value || "")).trim();
    const encoder = new TextEncoder();
    if (encoder.encode(source).length <= maxBytes) return source;
    let low = 0;
    let high = source.length;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if (encoder.encode(source.slice(0, middle)).length <= maxBytes) low = middle;
      else high = middle - 1;
    }
    return `${source.slice(0, low).trim()}…`;
  };

  const realSendButton = (target) => {
    const button = target?.closest?.(".chat-send-btn");
    if (!button || button.disabled || button.hasAttribute("disabled")) return null;
    if (["chat-send-btn--stop", "chat-send-btn--voice", "chat-send-btn--laolao-dictation", "chat-send-btn--queue"]
      .some((name) => button.classList.contains(name))) return null;
    return /send|发送/i.test(button.getAttribute("aria-label") || "") ? button : null;
  };
  const sites = {
    chatgpt: ["GPT", "https://chatgpt.com/", /^\/c\/[\w-]+$/],
    gemini: ["Gemini", "https://gemini.google.com/app", /^\/(?:u\/\d+\/)?app\/[\w-]+$/],
    doubao: ["豆包", "https://www.doubao.com/chat/", /^\/chat\/[\w-]+$/],
    deepseek: ["DeepSeek", "https://chat.deepseek.com/", /^\/a\/chat\/s\/[\w-]+$/],
  };
  const others = Object.keys(sites).filter(name => name !== "chatgpt");
  const binding = (name,key) => "pinkie:web-collab:" + name + ":" + key;
  const conversation = (name, raw) => {
    try {
      const u = new URL(raw);
      return u.origin === new URL(sites[name][1]).origin && !u.username && !u.password &&
        sites[name][2].test(u.pathname) ? u.origin + u.pathname : "";
    } catch { return ""; }
  };
  const same = (name, actual, expected) => actual === expected ||
    (name === "gemini" && expected === sites.gemini[1] && /^https:\/\/gemini\.google\.com\/u\/\d+\/app$/.test(actual));
  const normalize = text => text.replace(/\s+/g, " ").trim();
  const read = blob => new Promise((resolve,reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.split(",")[1]);
    reader.onerror = () => reject(new Error("无法读取附件"));
    reader.readAsDataURL(blob);
  });
  const waitEvent = (video, event) => new Promise((resolve,reject) => {
    const timer = setTimeout(() => finish(false), 12_000);
    function finish(ok) {
      clearTimeout(timer);
      video.onerror = video["on" + event] = null;
      if (ok) resolve(); else reject(new Error("视频解码失败，请改用 MP4"));
    }
    video.onerror = () => finish(false);
    video["on" + event] = () => finish(true);
  });
  // Sites with an image-only picker get a time-labelled contact sheet.
  async function frames(blob) {
    const video = document.createElement("video");
    video.muted = true;
    video.preload = "auto";
    const source = URL.createObjectURL(blob);
    try {
      const ready = waitEvent(video, "loadeddata");
      video.src = source;
      await ready;
      if (!Number.isFinite(video.duration) || !video.videoWidth) throw new Error("无法读取视频时长");
      const canvas = document.createElement("canvas");
      const width = 540, height = 360;
      canvas.width = width * 3; canvas.height = height * 3;
      const ctx = canvas.getContext("2d");
      ctx.fillRect(0,0,canvas.width,canvas.height);
      ctx.font = "18px sans-serif";
      ctx.fillStyle = "#fff";
      const scale = Math.min(width / video.videoWidth, (height - 32) / video.videoHeight);
      const w = video.videoWidth * scale, h = video.videoHeight * scale;
      for (let i = 0; i < 9; i++) {
        const seek = waitEvent(video, "seeked");
        video.currentTime = video.duration * (i + .5) / 9;
        await seek;
        const x = width * (i % 3), y = height * Math.floor(i / 3);
        ctx.drawImage(video,x + (width-w)/2,y + (height-32-h)/2,w,h);
        ctx.fillText(video.currentTime.toFixed(2) + " s",x+10,y+height-9);
      }
      return canvas.toDataURL("image/jpeg",.9).split(",")[1];
    } finally {
      video.removeAttribute("src"); video.load(); URL.revokeObjectURL(source);
    }
  }

  function draft(key) {
    const pane = [...document.querySelectorAll("openclaw-chat-pane")].find(p => p.state?.sessionKey === key);
    const attachments = [...(pane?.state.chatAttachments || [])];
    if (!attachments.length && (pane || document).querySelector(".agent-chat__input .chat-attachment-thumb")) {
      throw new Error("未能确认附件所属会话，已停止发送");
    }
    const unchanged = () => !pane || (pane.state.sessionKey === key &&
      attachments.length === (pane.state.chatAttachments?.length || 0) &&
      attachments.every((a,i) => a.id === pane.state.chatAttachments[i].id));
    return {
      attachments, unchanged,
      clear() {
        if (!pane || !attachments.length || !unchanged()) return;
        const picker = pane.querySelector(".agent-chat__file-input");
        if (picker && !picker.dispatchEvent(new CustomEvent("pinkie-web-attachments-sent", {
          detail:attachments.map(att => att.id), cancelable:true,
        }))) return;
        pane.state.chatAttachments = [];
        pane.state.requestUpdate?.();
        pane.requestUpdate?.();
        for (const att of attachments) if (att.previewUrl?.startsWith("blob:")) URL.revokeObjectURL(att.previewUrl);
      },
    };
  }

  async function encode(attachments, directVideo) {
    const files = [];
    let sampled = false, bytes = 0;
    if (attachments.length > 6) throw new Error("每次最多发送 6 个附件");
    for (const att of attachments) {
      const type = att.mimeType;
      if (!/^(image\/(png|jpeg|gif|webp)|video\/(mp4|webm|quicktime))$/.test(type)) {
        throw new Error("网页协作支持 PNG、JPEG、GIF、WebP、MP4、MOV 和 WebM");
      }
      const src = att.previewUrl || att.dataUrl || "";
      if (!src.startsWith("blob:" + location.origin + "/") && !src.startsWith("data:" + type + ";base64,")) {
        throw new Error("无法读取当前附件，请重新选择");
      }
      const blob = await (await fetch(src)).blob();
      const fallback = type.startsWith("video/") && !directVideo;
      if (!blob.size || blob.type !== type) throw new Error("附件已失效，请重新选择");
      if (fallback) {
        sampled = true;
        files.push({name:"frames-" + files.length + ".jpg",type:"image/jpeg",base64:await frames(blob)});
      } else {
        bytes += blob.size;
        if (bytes > 32 * 1024 * 1024) throw new Error("附件合计超过 32 MB，请先压缩");
        files.push({name:att.fileName || "media-" + files.length + "." + type.split("/")[1],type,base64:await read(blob)});
      }
    }
    return {files, sampled};
  }

  function create({sessionKey, storageKey, sync, canSwitch, control, toast, wait, rpc, bridge}) {
    let busy = "", generation = 0, justSigned = "", justTimer = 0;
    const signed = {}, AUTH_SVG = '<svg class="pk-web-auth-svg" viewBox="0 0 14 14" aria-hidden="true"><circle class="pk-web-auth-ring" cx="7" cy="7" r="5.3"/><path class="pk-web-auth-check" d="M4.3 7.1l1.8 1.8 3.6-3.7"/></svg>';
    const cancel = () => { generation++; }, selection = () => { try { const n = localStorage.getItem(storageKey()); return sessionKey() && others.includes(n) ? n : ""; } catch { return ""; } };
    const target = (name,key) => conversation(name,localStorage.getItem(binding(name,key))) || sites[name][1];
    const call = (provider,op,args={}) => control(op,{...args,provider},op === "media" ? 45_000 : 15_000,"web-collab");
    const openLogin = (provider, action = "login") => { const h = window.webkit?.messageHandlers?.pinkieWebCollabLogin; return h ? (h.postMessage({action, provider}), true) : false; };
    const applyAuth = (detail = {}, isLogin = false) => {
      if (detail.sessions && typeof detail.sessions === "object") {
        for (const [k, v] of Object.entries(detail.sessions)) signed[k] = Boolean(v);
      } else if (detail.provider) {
        signed[detail.provider] = Boolean(detail.loggedIn);
      }
      if (isLogin && detail.loggedIn && detail.closed) {
        justSigned = String(detail.provider || "");
        clearTimeout(justTimer);
        justTimer = setTimeout(() => { justSigned = ""; sync(); }, 2600);
        toast("✓ " + (detail.label || detail.provider) + " 已登录并保持会员会话");
      }
      sync();
    };
    window.addEventListener("pinkie:web-collab-auth", e => applyAuth(e.detail, false)); window.addEventListener("pinkie:web-collab-login", e => applyAuth(e.detail, true));
    openLogin("", "status");
    const foreignPane = event => { const key = event.target?.closest?.("openclaw-chat-pane")?.state?.sessionKey; return key && key !== sessionKey(); };
    function render(actions,gpt) {
      if (!bridge()) return;
      const container = actions.closest(".agent-chat__input");
      const enabled = Boolean(gpt || selection());
      container?.toggleAttribute("data-web-media",enabled);
      const picker = container?.querySelector(".agent-chat__file-input");
      if (picker && enabled && !picker.accept.includes("video/")) {
        picker.dataset.webAccept = picker.accept;
        picker.accept += ",video/mp4,video/webm,video/quicktime";
      } else if (picker && !enabled && picker.dataset.webAccept !== undefined) {
        picker.accept = picker.dataset.webAccept;
        delete picker.dataset.webAccept;
      }
      for (const name of others) {
        let button = actions.querySelector('[data-web-provider="' + name + '"]');
        const label = sites[name][0];
        if (!button) {
          button = document.createElement("button"); button.type = "button"; button.className = "pinkie-web-provider"; button.dataset.webProvider = name; button.setAttribute("aria-label","网页 " + label + " 协作");
          button.addEventListener("click", () => {
            const key = sessionKey(), next = selection() !== name;
            if (!key || !canSwitch() || (busy && next)) return toast("请先选择会话或等待本轮协作结束");
            try { localStorage.setItem(storageKey(),next ? name : "0"); } catch { return toast("无法保存协作开关"); }
            cancel(); sync(); if (next) openLogin(name, "ensure-login");
            toast(next ? "碧琪会按需在后台调用 " + label + "，不自动转发聊天" : "已关闭后台协作");
          });
          button.addEventListener("pinkie:web-login", () => { if (!openLogin(name, "login")) void call(name, "login").catch(() => toast("请在碧琪 Mac 版登录 " + label)); });
          button.addEventListener("pinkie:new-chat", () => { if (busy || !sessionKey()) return toast("请先选择会话或等待本轮协作结束"); const key = sessionKey(); void rpc()("pinkie.webGpt.newChat",{sessionKey:key,provider:name},8000).then(() => { localStorage.removeItem(binding(name,key)); toast("下次调用 " + label + " 时开始新对话"); }).catch(()=>toast("未能重置网页对话")); });
          actions.appendChild(button);
        }
        const active = selection() === name, isSigned = signed[name] === true;
        button.hidden = !active && document.documentElement.dataset.pinkieTray === "1"; button.classList.toggle("is-active",active);
        if (button.getAttribute("aria-pressed") !== String(active)) button.setAttribute("aria-pressed",String(active));
        if (button.dataset.webSignedIn !== (isSigned ? "1" : "0")) button.dataset.webSignedIn = isSigned ? "1" : "0";
        if (button.dataset.webJustSigned !== (justSigned === name ? "1" : "0")) button.dataset.webJustSigned = justSigned === name ? "1" : "0";
        const title = (active ? "关闭" : "开启") + label + " 后台协作" + (isSigned ? "（已登录）" : ""), text = (name === "gemini" ? "✦ " : "") + label + (busy === name ? " · 等待回复" : ""), renderKey = (isSigned ? "1:" : "0:") + text;
        if (button.title !== title) button.title = title;
        if (button.dataset.renderKey !== renderKey) { button.dataset.renderKey = renderKey; if (isSigned) button.innerHTML = AUTH_SVG + text; else button.textContent = text; }
      }
      const gptBtn = actions.querySelector(".laolao-web-gpt-collab");
      if (gptBtn) { const gOk = signed.chatgpt === true ? "1" : "0", gJust = justSigned === "chatgpt" ? "1" : "0"; if (gptBtn.dataset.webSignedIn !== gOk) gptBtn.dataset.webSignedIn = gOk; if (gptBtn.dataset.webJustSigned !== gJust) gptBtn.dataset.webJustSigned = gJust; }
    }

    async function send(name, preview, key, isCurrent, options={}) {
      if (busy) throw new Error("请等待上一条网页回复");
      const label = sites[name][0], turn = generation;
      const check = () => {
        if (!isCurrent() || turn !== generation || key !== sessionKey()) throw new Error("会话或协作方式已切换，已停止处理");
      };
      const snap = async () => {
        const page = await call(name,"snapshot") || {};
        check();
        if (page.login) { openLogin(name, "login"); throw new Error("请在弹出的登录窗口登录 " + label + "，登录后会自动关闭并保持"); }
        if (page.work) throw new Error("请先切换到普通聊天");
        return page;
      };
      busy = name;
      sync();
      try {
        check();
        const current = options.draft || draft(key);
        const url = options.url || target(name,key);
        let page = await snap();
        if (!same(name,page.url,url)) await call(name,"open",{url});
        for (let i = 0; i < 60; i++) {
          if (page.ready && same(name,page.url,url) && (conversation(name,url) || (!page.users && !page.answers))) break;
          if (i === 59) throw new Error(label + " 对话还没就绪，请检查网页");
          await wait(500);
          page = await snap();
        }
        if (page.generating) throw new Error(label + " 仍在生成上一条回复");
        const command = /^(?:\/生图|\/视频)(?:\s+|$)/.exec(preview.trim());
        const output = command ? (command[0].startsWith("/视频") ? "video" : "image") : "";
        if (!output && page.output) throw new Error("Gemini 仍在生成模式，请取消网页工具或用 /生图、/视频 明确指定");
        if (command) {
          const prompt = preview.trim().slice(command[0].length);
          if (!prompt) throw new Error("请在指令后面描述要生成的内容");
          preview = (output === "video" ? "请直接生成视频文件：" : "请直接生成图片：") + prompt;
        }
        if (name === "gemini" && output && output !== page.output) {
          await call(name,"output",{url:page.url,text:preview,users:page.users,answers:page.answers,output});
          page = await snap();
          if (page.output !== output || !same(name,page.url,url)) throw new Error("生成工具还没就绪，未发送");
        }
        const {files,sampled} = await encode(current.attachments,page.videoInput);
        const text = (preview.trim() || "请分析这些附件。") + (sampled ? "\n视频已在本机转成带秒数的九帧拼图，不含音频。请只根据可见画面回答。" : "");
        const payload = {url:page.url,text,output,users:page.users,answers:page.answers,minTiles:page.tiles + files.length};
        const checkDraft = () => {
          check();
          if (!current.unchanged()) throw new Error("附件已更改，请确认后重新发送");
        };
        checkDraft();
        if (files.length) {
          toast(sampled ? "正在上传图片和视频关键帧，不含声音" : "正在上传附件到 " + label);
          await call(name,"upload",{...payload,files});
          let settled = 0;
          for (let i = 0; i < 90; i++) {
            await wait(1000);
            const state = await snap();
            settled = !state.uploading && state.tiles >= payload.minTiles ? settled + 1 : 0;
            if (settled >= 2) break;
            if (i === 89) throw new Error("未能确认全部附件上传完成，未点发送");
          }
        }
        checkDraft();
        await call(name,"fill",payload);
        for (let i = 0; i < 24; i++) {
          await wait(200);
          checkDraft();
          const result = await call(name,"send",payload);
          if (result.sent) break;
          if (i === 23) throw new Error("发送键不可用，请检查网页草稿");
        }
        let bound = conversation(name,url), previous = "", stable = 0, confirmed = false;
        for (let i = 0; i < (output ? 900 : 300); i++) {
          await wait(i < 12 ? 500 : 1000);
          const next = await snap();
          if (next.transient) continue;
          if (!next.url || (bound && next.url !== bound)) throw new Error("网页已切换，已停止接收");
          if (next.users > page.users) {
            if (next.users !== page.users+1 || normalize(next.question) !== normalize(text)) {
              throw new Error("网页出现其他提问，已停止接收");
            }
            if (!confirmed) {
              confirmed = true;
              toast("已发往 " + label + "，正在等网页回复");
              await options.onSent?.();
            }
            if (!bound && conversation(name,next.url)) {
              bound = next.url;
              if (options.bind) await options.bind(bound);
              else localStorage.setItem(binding(name,key),bound);
            }
          }
          if (!confirmed && i >= 22) throw new Error("网页未确认收到问题，请检查网页，未重复发送");
          const media = next.media || [];
          const reply = String(next.reply || "").trim();
          if (!confirmed || next.users !== page.users+1 || next.answers <= page.answers ||
              (!reply && !media.length) || next.generating) { stable = 0; continue; }
          const fingerprint = JSON.stringify([reply,media]);
          stable = previous === fingerprint ? stable+1 : 0;
          previous = fingerprint;
          if (stable < 3) continue;
          // Never trust a site-supplied local MEDIA directive.
          const parts = [reply.replace(/MEDIA\s*:/gi,"MEDIA：")];
          if (output && !media.includes(output === "video" ? "VIDEO" : "IMG")) parts.push("本轮未取到目标格式的文件，请检查右侧网页。");
          if (sampled) parts.push("本轮视频仅发送了 9 帧画面，不含声音。");
          for (let index=0; index<media.length; index++) {
            check();
            try {
              const saved = await call(name,"media",{url:next.url,users:next.users,answers:next.answers,question:next.question,index});
              parts.push("MEDIA:" + saved.path);
            } catch { parts.push("媒体原件请在" + (bound ? "[网页对话](" + bound + ")" : "右侧网页") + "查看。"); }
          }
          check();
          return parts.filter(Boolean).join("\n");
        }
        throw new Error("等待网页回复超时，请检查右侧网页");
      } finally { busy = ""; sync(); }
    }

    async function prepare(preview,isCurrent) {
      const name = selection(), key = sessionKey(), turn = generation;
      const current = () => isCurrent() && generation === turn && key === sessionKey() && name === selection();
      try {
        const request = rpc();
        if (!request || !bridge()) throw new Error("请在碧琪 Mac 版使用网页协作");
        const submitted = draft(key);
        if (!preview.trim() && !submitted.attachments.length) throw new Error("请先输入问题或添加附件");
        const reply = await send(name,preview,key,current,{draft:submitted});
        if (!current()) return "cancelled";
        const label = sites[name][0];
        const displayed = await request("chat.inject",{
          sessionKey:key,label:"网页 " + label,
          message:["你问：" + (preview || "分析附件"),"",label + " 回复：",reply].join("\n"),
        },12_000);
        if (!displayed?.ok) throw new Error("无法保存网页回复");
        if (!current()) return "cancelled";
        submitted.clear();
        toast(label + " 已回复");
        return "web-direct";
      } catch (error) {
        if (!current()) return "cancelled";
        toast(error.message + "；草稿已保留，未调用本地模型");
        return "blocked";
      }
    }
    return {render,selection,cancel,prepare,send,draft,foreignPane};
  }
  (window.Pinkie ??= {}).webCollab = {create,truncateUtf8,realSendButton};
})();
