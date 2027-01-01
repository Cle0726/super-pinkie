/* 桌面端个人资料编辑器：昵称、碧琪称呼、个性签名、自由拖动缩放裁剪头像、官方预设印章与配色。
 * 全局仅挂载 window.Pinkie.profileEditor。 */
(() => {
  "use strict";
  const Pinkie = window.Pinkie = window.Pinkie || {};
  if (Pinkie.profileEditor) return;

  const ACCENTS = Object.freeze([
    {id: "rose", label: "玫瑰封蜡", hex: "#822744"},
    {id: "sakura", label: "丝带柔粉", hex: "#c95484"},
    {id: "cobalt", label: "晴空钴蓝", hex: "#2f4bb0"},
    {id: "sage", label: "松雨青绿", hex: "#2f6f55"},
    {id: "amber", label: "暖纸琥珀", hex: "#a66321"},
    {id: "plum", label: "暮色鸢尾", hex: "#6b4596"},
  ]);
  const ACCENT_MAP = new Map(ACCENTS.map((item) => [item.id, item.hex]));

  const PRESETS = Object.freeze([
    {id: "pinkie", label: "派对气球", svg: '<path d="M9 11a4 4 0 1 1 0-8 4 4 0 0 1 0 8Zm6 2a3.5 3.5 0 1 1 0-7 3.5 3.5 0 0 1 0 7ZM9 11c0 3 2 5 2 9m4-7c0 2.5-2 4.5-4 7"/>'},
    {id: "star", label: "星辰封蜡", svg: '<path d="m12 3 2.5 5.4 5.9.7-4.4 4 1.2 5.9L12 16l-5.2 3 1.2-5.9-4.4-4 5.9-.7Z"/>'},
    {id: "cupcake", label: "纸杯蛋糕", svg: '<path d="M6 12h12l-1.5 7.5a1.5 1.5 0 0 1-1.5 1.2H9a1.5 1.5 0 0 1-1.5-1.2L6 12Zm0 0a3 3 0 0 1 1.4-5.6A4.2 4.2 0 0 1 12 4a4.2 4.2 0 0 1 4.6 2.4A3 3 0 0 1 18 12M12 4V2.5"/>'},
    {id: "cat", label: "黑猫守花", svg: '<path d="M5 10 6.5 4.5 10 7.5h4l3.5-3L19 10v4.5a5.5 5.5 0 0 1-14 0V10Zm4.5 3h.01m4.99 0h.01M10.5 16c.8.7 2.2.7 3 0"/>'},
    {id: "leaf", label: "松雨枝叶", svg: '<path d="M19 5C11 5 6 10 6 18c8 0 13-5 13-13ZM6 18l8-8m-5 8-3 2"/>'},
    {id: "wave", label: "海风浪花", svg: '<path d="M3 10c2-2 4-2 6 0s4 2 6 0 4-2 6 0M3 15c2-2 4-2 6 0s4 2 6 0 4-2 6 0"/>'},
    {id: "ribbon", label: "丝带蝴蝶结", svg: '<path d="M12 12 5.5 7.5A2.5 2.5 0 0 0 4 12a2.5 2.5 0 0 0 1.5 4.5L12 12Zm0 0 6.5-4.5A2.5 2.5 0 0 1 20 12a2.5 2.5 0 0 1-1.5 4.5L12 12Zm0 0-2 8m2-8 2 8"/>'},
    {id: "spark", label: "灵感星芒", svg: '<path d="M12 3c.7 5.2 2.8 7.3 8 8-5.2.7-7.3 2.8-8 8-.7-5.2-2.8-7.3-8-8 5.2-.7 7.3-2.8 8-8Z"/>'},
  ]);
  const PRESET_MAP = new Map(PRESETS.map((item) => [item.id, item]));

  const STYLES = Object.freeze([
    {id: "auto", label: "自动"},
    {id: "short", label: "简洁"},
    {id: "steps", label: "分步"},
  ]);

  const MAX_AVATAR_B64 = 196608;
  const OUTPUT_SIZE = 256;

  function resolveAccent(value) {
    const clean = String(value || "").trim().toLowerCase();
    if (ACCENT_MAP.has(clean)) return ACCENT_MAP.get(clean);
    if (/^#[0-9a-f]{6}$/.test(clean)) return clean;
    return "";
  }

  function avatarDataUrl(avatar) {
    if (!avatar || typeof avatar !== "string" || avatar.startsWith("preset:")) return "";
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(avatar) || avatar.length > MAX_AVATAR_B64) return "";
    const mime = avatar.startsWith("iVBORw0KGgo") ? "image/png" : "image/jpeg";
    return `data:${mime};base64,${avatar}`;
  }

  function paintFace(node, {name = "", avatar = "", accent = "", fallbackSvg = ""} = {}) {
    if (!node) return;
    const color = resolveAccent(accent);
    const customAccent = Boolean(color && String(accent || "").trim().toLowerCase() !== "rose");
    const presetId = typeof avatar === "string" && avatar.startsWith("preset:") ? avatar.slice(7) : "";
    const preset = presetId ? PRESET_MAP.get(presetId) : null;
    const imgUrl = !preset ? avatarDataUrl(avatar) : "";
    const initial = (Array.from(String(name || "").trim())[0] || "").toUpperCase();
    const stamp = `${imgUrl ? "img:" + avatar.slice(0, 24) + ":" + avatar.length : preset ? "p:" + preset.id : "i:" + initial}|${customAccent ? color : ""}`;
    if (node.dataset.profileStamp === stamp && node.firstChild) return;
    node.dataset.profileStamp = stamp;
    if (customAccent) {
      node.style.background = color;
      node.style.color = "#fbf8f1";
    } else {
      node.style.removeProperty("background");
      node.style.removeProperty("color");
    }
    if (imgUrl) {
      const img = document.createElement("img");
      img.src = imgUrl;
      img.alt = "";
      img.decoding = "async";
      node.replaceChildren(img);
    } else if (preset) {
      node.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${preset.svg}</svg>`;
    } else if (initial) {
      node.textContent = initial;
    } else if (fallbackSvg) {
      node.innerHTML = fallbackSvg;
    } else {
      node.textContent = "P";
    }
  }

  const el = (tag, className, parent, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = String(text);
    if (parent) parent.appendChild(node);
    return node;
  };
  const request = (method, params = {}, timeout = 20000) => {
    const send = window.__laolaoSidebar?.gwRequest;
    if (typeof send !== "function") return Promise.reject(new Error("还没连上碧琪，请稍后再试。"));
    return send(`pinkie.${method}`, params, timeout);
  };
  const plainError = (error) => {
    const text = String(error?.message || error || "");
    return /[\u3400-\u9fff]/.test(text) ? text.replace(/^Error:\s*/, "") : "操作没有完成，请稍后再试。";
  };

  let layer = null;
  let opener = null;

  function close() {
    if (!layer) return;
    layer.remove();
    layer = null;
    opener?.focus?.({preventScroll: true});
    opener = null;
  }

  function hasAlphaPixels(canvas) {
    try {
      const ctx = canvas.getContext("2d");
      const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      for (let i = 3; i < data.length; i += 16) {
        if (data[i] < 250) return true;
      }
    } catch {}
    return false;
  }

  function exportCroppedAvatar(image, crop) {
    const canvas = document.createElement("canvas");
    canvas.width = OUTPUT_SIZE;
    canvas.height = OUTPUT_SIZE;
    const ctx = canvas.getContext("2d");
    const rotRad = ((crop.rotate % 360) * Math.PI) / 180;
    const swapped = Math.abs(crop.rotate % 180) === 90;
    const srcW = swapped ? image.naturalHeight : image.naturalWidth;
    const srcH = swapped ? image.naturalWidth : image.naturalHeight;
    const baseScale = OUTPUT_SIZE / Math.min(srcW, srcH);
    const totalScale = baseScale * crop.zoom;

    ctx.clearRect(0, 0, OUTPUT_SIZE, OUTPUT_SIZE);
    ctx.save();
    ctx.translate(OUTPUT_SIZE / 2 + crop.offsetX * (OUTPUT_SIZE / crop.stageSize), OUTPUT_SIZE / 2 + crop.offsetY * (OUTPUT_SIZE / crop.stageSize));
    ctx.rotate(rotRad);
    ctx.scale(totalScale, totalScale);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(image, -image.naturalWidth / 2, -image.naturalHeight / 2);
    ctx.restore();

    if (hasAlphaPixels(canvas)) {
      const png = canvas.toDataURL("image/png").split(",")[1] || "";
      if (png && png.length <= MAX_AVATAR_B64) return png;
    }

    // Fill warm paper background for JPEG when transparency didn't fit or wasn't present
    const flat = document.createElement("canvas");
    flat.width = OUTPUT_SIZE;
    flat.height = OUTPUT_SIZE;
    const fctx = flat.getContext("2d");
    fctx.fillStyle = "#fbf8f1";
    fctx.fillRect(0, 0, OUTPUT_SIZE, OUTPUT_SIZE);
    fctx.drawImage(canvas, 0, 0);
    for (const quality of [0.88, 0.80, 0.72, 0.62]) {
      const b64 = flat.toDataURL("image/jpeg", quality).split(",")[1] || "";
      if (b64 && b64.length <= MAX_AVATAR_B64) return b64;
    }
    throw new Error("照片太大了，请换一张再试。");
  }

  async function open({onSaved} = {}) {
    opener = document.activeElement;
    close();
    Pinkie.official?.loadSerif?.();

    const root = el("div", "", null);
    root.id = "pinkie-profile-editor";
    root.setAttribute("role", "dialog");
    root.setAttribute("aria-modal", "true");
    root.setAttribute("aria-label", "编辑个人资料");
    root.addEventListener("click", (event) => { if (event.target === root) close(); });
    root.addEventListener("keydown", (event) => {
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); close(); }
    });
    layer = root;
    document.body.append(root);

    const sheet = el("div", "pinkie-pe__sheet", root);
    const top = el("header", "pinkie-pe__top", sheet);
    const titleBox = el("div", "", top);
    el("span", "pinkie-pe__badge", titleBox, "个人资料");
    el("h2", "", titleBox, "头像与名字");
    const closeBtn = el("button", "pinkie-pe__close", top, "✕");
    closeBtn.type = "button";
    closeBtn.setAttribute("aria-label", "关闭");
    closeBtn.addEventListener("click", close);

    const body = el("div", "pinkie-pe__body", sheet);
    const status = el("p", "pinkie-pe__status", sheet, "正在读取云端资料…");
    status.setAttribute("role", "status");
    const setNote = (msg, tone = "") => {
      status.textContent = msg || "";
      status.dataset.tone = tone;
      status.hidden = !msg;
    };

    let current = null;
    try {
      current = await request("official.profile", {}, 15000);
      setNote("");
    } catch (error) {
      setNote(plainError(error), "error");
      return;
    }
    if (layer !== root) return;

    const draft = {
      displayName: String(current.displayName || ""),
      callName: String(current.callName || ""),
      bio: String(current.bio || ""),
      avatar: String(current.avatar || ""),
      accent: String(current.accent || "rose"),
      style: String(current.style || "auto"),
      revision: String(current.revision || ""),
    };

    // ── 左栏：头像预览 + 自由裁剪画布 + 预设印章 + 配色 ──
    const left = el("div", "pinkie-pe__col pinkie-pe__col--avatar", body);
    const previewRow = el("div", "pinkie-pe__preview-row", left);
    const previewFace = el("div", "pinkie-pe__avatar-preview", previewRow);
    const uploadControls = el("div", "pinkie-pe__upload-col", previewRow);
    const fileInput = el("input", "", uploadControls);
    fileInput.type = "file";
    fileInput.accept = "image/png,image/jpeg,image/webp,image/gif,image/avif";
    fileInput.hidden = true;

    const btnRow = el("div", "pinkie-pe__btn-row", uploadControls);
    const pickBtn = el("button", "pinkie-pe__btn pinkie-pe__btn--primary", btnRow, "上传照片");
    pickBtn.type = "button";
    pickBtn.addEventListener("click", () => fileInput.click());
    const resetAvatarBtn = el("button", "pinkie-pe__btn", btnRow, "用名字首字");
    resetAvatarBtn.type = "button";
    el("p", "pinkie-pe__hint", uploadControls, "支持拖入照片自由拖动、缩放与旋转，也可直接选官方印章。");

    // 交互式裁剪面板（选照片后展开）
    const cropBox = el("div", "pinkie-pe__crop", left);
    cropBox.hidden = true;
    const STAGE_SIZE = 200;
    const cropCanvas = el("canvas", "pinkie-pe__crop-canvas", cropBox);
    cropCanvas.width = STAGE_SIZE * 2;
    cropCanvas.height = STAGE_SIZE * 2;
    const cropTools = el("div", "pinkie-pe__crop-tools", cropBox);
    const zoomLabel = el("label", "pinkie-pe__zoom", cropTools);
    el("span", "", zoomLabel, "缩放");
    const zoomRange = el("input", "", zoomLabel);
    zoomRange.type = "range"; zoomRange.min = "1"; zoomRange.max = "3.5"; zoomRange.step = "0.02"; zoomRange.value = "1";
    const cropBtns = el("div", "pinkie-pe__btn-row", cropTools);
    const rotBtn = el("button", "pinkie-pe__btn", cropBtns, "旋转 90°");
    rotBtn.type = "button";
    const recenterBtn = el("button", "pinkie-pe__btn", cropBtns, "居中");
    recenterBtn.type = "button";
    const applyCropBtn = el("button", "pinkie-pe__btn pinkie-pe__btn--primary", cropBtns, "应用裁剪");
    applyCropBtn.type = "button";
    const cancelCropBtn = el("button", "pinkie-pe__btn", cropBtns, "取消");
    cancelCropBtn.type = "button";

    let cropImage = null;
    const cropState = {zoom: 1, offsetX: 0, offsetY: 0, rotate: 0, stageSize: STAGE_SIZE};

    function clampCrop() {
      if (!cropImage) return;
      const swapped = Math.abs(cropState.rotate % 180) === 90;
      const srcW = swapped ? cropImage.naturalHeight : cropImage.naturalWidth;
      const srcH = swapped ? cropImage.naturalWidth : cropImage.naturalHeight;
      const baseScale = STAGE_SIZE / Math.min(srcW, srcH);
      const dispW = srcW * baseScale * cropState.zoom;
      const dispH = srcH * baseScale * cropState.zoom;
      const maxX = Math.max(0, (dispW - STAGE_SIZE) / 2);
      const maxY = Math.max(0, (dispH - STAGE_SIZE) / 2);
      cropState.offsetX = Math.max(-maxX, Math.min(maxX, cropState.offsetX));
      cropState.offsetY = Math.max(-maxY, Math.min(maxY, cropState.offsetY));
    }

    function drawCrop() {
      if (!cropImage) return;
      clampCrop();
      const ctx = cropCanvas.getContext("2d");
      const w = cropCanvas.width, h = cropCanvas.height, dpr = 2;
      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = "#f3ede3";
      ctx.fillRect(0, 0, w, h);
      const swapped = Math.abs(cropState.rotate % 180) === 90;
      const srcW = swapped ? cropImage.naturalHeight : cropImage.naturalWidth;
      const srcH = swapped ? cropImage.naturalWidth : cropImage.naturalHeight;
      const baseScale = (STAGE_SIZE * dpr) / Math.min(srcW, srcH);
      ctx.save();
      ctx.translate(w / 2 + cropState.offsetX * dpr, h / 2 + cropState.offsetY * dpr);
      ctx.rotate(((cropState.rotate % 360) * Math.PI) / 180);
      ctx.scale(baseScale * cropState.zoom, baseScale * cropState.zoom);
      ctx.drawImage(cropImage, -cropImage.naturalWidth / 2, -cropImage.naturalHeight / 2);
      ctx.restore();
      // 柔和取景辅助圆框
      ctx.save();
      ctx.strokeStyle = "rgba(255, 255, 255, 0.78)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(w / 2, h / 2, w / 2 - 4, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    let dragging = null;
    cropCanvas.addEventListener("pointerdown", (e) => {
      dragging = {id: e.pointerId, x: e.clientX, y: e.clientY, ox: cropState.offsetX, oy: cropState.offsetY};
      cropCanvas.setPointerCapture(e.pointerId);
    });
    cropCanvas.addEventListener("pointermove", (e) => {
      if (!dragging || dragging.id !== e.pointerId) return;
      cropState.offsetX = dragging.ox + (e.clientX - dragging.x);
      cropState.offsetY = dragging.oy + (e.clientY - dragging.y);
      drawCrop();
    });
    const endDrag = (e) => { if (dragging?.id === e.pointerId) dragging = null; };
    cropCanvas.addEventListener("pointerup", endDrag);
    cropCanvas.addEventListener("pointercancel", endDrag);
    cropCanvas.addEventListener("wheel", (e) => {
      e.preventDefault();
      const next = Math.max(1, Math.min(3.5, cropState.zoom + (e.deltaY < 0 ? 0.12 : -0.12)));
      cropState.zoom = Number(next.toFixed(2));
      zoomRange.value = String(cropState.zoom);
      drawCrop();
    }, {passive: false});
    zoomRange.addEventListener("input", () => { cropState.zoom = Number(zoomRange.value) || 1; drawCrop(); });
    rotBtn.addEventListener("click", () => { cropState.rotate = (cropState.rotate + 90) % 360; drawCrop(); });
    recenterBtn.addEventListener("click", () => { cropState.zoom = 1; cropState.offsetX = 0; cropState.offsetY = 0; zoomRange.value = "1"; drawCrop(); });
    cancelCropBtn.addEventListener("click", () => { cropImage = null; cropBox.hidden = true; });
    applyCropBtn.addEventListener("click", () => {
      if (!cropImage) return;
      try {
        draft.avatar = exportCroppedAvatar(cropImage, cropState);
        cropImage = null;
        cropBox.hidden = true;
        refreshPreview();
        setNote("裁剪已应用，别忘了点保存。", "success");
      } catch (error) {
        setNote(plainError(error), "error");
      }
    });

    function loadPhotoFile(file) {
      if (!file || !file.type.startsWith("image/")) {
        setNote("请选择常见图片文件（JPG / PNG / WebP）。", "error");
        return;
      }
      if (file.size > 12 * 1024 * 1024) {
        setNote("单张图片请小于 12 MB。", "error");
        return;
      }
      const reader = new FileReader();
      reader.onload = () => {
        const img = new Image();
        img.onload = () => {
          cropImage = img;
          cropState.zoom = 1; cropState.offsetX = 0; cropState.offsetY = 0; cropState.rotate = 0;
          zoomRange.value = "1";
          cropBox.hidden = false;
          drawCrop();
          setNote("拖动图片调整构图，滚动或滑动可缩放，满意后点「应用裁剪」。");
        };
        img.onerror = () => setNote("这张图片无法读取，请换一张。", "error");
        img.src = String(reader.result || "");
      };
      reader.readAsDataURL(file);
    }
    fileInput.addEventListener("change", () => {
      if (fileInput.files?.[0]) loadPhotoFile(fileInput.files[0]);
      fileInput.value = "";
    });
    for (const ev of ["dragover", "dragenter"]) {
      left.addEventListener(ev, (e) => { e.preventDefault(); left.classList.add("is-drop"); });
    }
    for (const ev of ["dragleave", "drop"]) {
      left.addEventListener(ev, () => left.classList.remove("is-drop"));
    }
    left.addEventListener("drop", (e) => {
      e.preventDefault();
      if (e.dataTransfer?.files?.[0]) loadPhotoFile(e.dataTransfer.files[0]);
    });

    // 官方预设印章
    el("span", "pinkie-pe__label", left, "官方印章头像");
    const presetGrid = el("div", "pinkie-pe__presets", left);
    const presetBtns = new Map();
    for (const item of PRESETS) {
      const b = el("button", "pinkie-pe__preset", presetGrid);
      b.type = "button";
      b.title = item.label;
      b.setAttribute("aria-label", item.label);
      b.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${item.svg}</svg>`;
      b.addEventListener("click", () => {
        cropImage = null; cropBox.hidden = true;
        draft.avatar = `preset:${item.id}`;
        refreshPreview();
      });
      presetBtns.set(item.id, b);
    }

    // 印章与头像底色
    el("span", "pinkie-pe__label", left, "印章配色");
    const swatchRow = el("div", "pinkie-pe__swatches", left);
    const swatchBtns = new Map();
    for (const item of ACCENTS) {
      const b = el("button", "pinkie-pe__swatch", swatchRow);
      b.type = "button";
      b.title = item.label;
      b.setAttribute("aria-label", item.label);
      b.style.background = item.hex;
      b.addEventListener("click", () => { draft.accent = item.id; refreshPreview(); });
      swatchBtns.set(item.id, b);
    }
    const customColorWrap = el("label", "pinkie-pe__color-custom", swatchRow);
    customColorWrap.title = "自定义颜色";
    el("span", "", customColorWrap, "自选");
    const customColorInput = el("input", "", customColorWrap);
    customColorInput.type = "color";
    customColorInput.value = resolveAccent(draft.accent) || "#822744";
    customColorInput.addEventListener("input", () => {
      draft.accent = customColorInput.value.toLowerCase();
      refreshPreview();
    });

    resetAvatarBtn.addEventListener("click", () => {
      cropImage = null; cropBox.hidden = true;
      draft.avatar = "";
      refreshPreview();
    });

    // ── 右栏：昵称、碧琪称呼、个性签名、回复风格 ──
    const right = el("form", "pinkie-pe__col pinkie-pe__form", body);
    right.noValidate = true;

    function makeField(title, maxLen, placeholder, value, multiline = false) {
      const wrap = el("label", "pinkie-pe__field", right);
      const head = el("span", "pinkie-pe__field-head", wrap);
      el("span", "pinkie-pe__label", head, title);
      const count = el("span", "pinkie-pe__counter", head, `${Array.from(value).length} / ${maxLen}`);
      const input = el(multiline ? "textarea" : "input", "pinkie-pe__input", wrap);
      if (!multiline) input.type = "text";
      else input.rows = 3;
      input.maxLength = maxLen;
      input.placeholder = placeholder;
      input.value = value;
      input.addEventListener("input", () => {
        count.textContent = `${Array.from(input.value).length} / ${maxLen}`;
      });
      return input;
    }

    const nameInput = makeField("显示昵称", 40, "你在碧琪里展示的名字", draft.displayName);
    nameInput.addEventListener("input", () => { draft.displayName = nameInput.value; refreshPreview(); });
    const callInput = makeField("碧琪怎么称呼你（选填）", 24, "例如：小陈、老板、宝子", draft.callName);
    callInput.addEventListener("input", () => { draft.callName = callInput.value; });
    const bioInput = makeField("个性签名 / 简介（选填）", 120, "写一句介绍或最近状态…", draft.bio, true);
    bioInput.addEventListener("input", () => { draft.bio = bioInput.value; });

    el("span", "pinkie-pe__label", right, "默认回复风格");
    const styleRow = el("div", "pinkie-pe__styles", right);
    const styleBtns = new Map();
    for (const item of STYLES) {
      const b = el("button", "pinkie-pe__style-chip", styleRow, item.label);
      b.type = "button";
      b.addEventListener("click", () => { draft.style = item.id; refreshPreview(); });
      styleBtns.set(item.id, b);
    }

    const actions = el("div", "pinkie-pe__actions", right);
    const cancelBtn = el("button", "pinkie-pe__btn", actions, "取消");
    cancelBtn.type = "button";
    cancelBtn.addEventListener("click", close);
    const saveBtn = el("button", "pinkie-pe__btn pinkie-pe__btn--primary", actions, "保存资料");
    saveBtn.type = "submit";

    function refreshPreview() {
      const accentHex = resolveAccent(draft.accent) || "#822744";
      previewFace.dataset.profileStamp = "";
      paintFace(previewFace, {name: draft.displayName, avatar: draft.avatar, accent: accentHex});
      for (const [id, node] of presetBtns) {
        const active = draft.avatar === `preset:${id}`;
        node.setAttribute("aria-pressed", String(active));
        node.style.color = active ? accentHex : "";
      }
      for (const [id, node] of swatchBtns) {
        node.setAttribute("aria-pressed", String(draft.accent === id));
      }
      customColorInput.value = accentHex;
      for (const [id, node] of styleBtns) {
        node.setAttribute("aria-pressed", String(draft.style === id));
      }
    }
    refreshPreview();

    let saving = false;
    right.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (saving) return;
      if (cropImage && !cropBox.hidden) {
        try {
          draft.avatar = exportCroppedAvatar(cropImage, cropState);
          cropImage = null;
          cropBox.hidden = true;
        } catch (error) {
          setNote(plainError(error), "error");
          return;
        }
      }
      const cleanName = draft.displayName.trim();
      if (!cleanName || Array.from(cleanName).length > 40) {
        setNote("昵称需要 1 到 40 个字符。", "error");
        nameInput.focus();
        return;
      }
      saving = true;
      saveBtn.disabled = true;
      setNote("正在同步到云端与本机…");
      try {
        const saved = await request("official.profile.save", {
          displayName: cleanName,
          callName: draft.callName.trim(),
          bio: draft.bio.trim(),
          avatar: draft.avatar,
          accent: draft.accent,
          style: draft.style,
          revision: draft.revision,
        }, 20000);
        draft.revision = saved.revision || draft.revision;
        onSaved?.(saved);
        Pinkie.official?.syncProfile?.(saved);
        setNote(saved.cloudSynced === false ? "已保存到本机（联网后自动同步）" : "资料已保存并同步到云端。", "success");
        setTimeout(() => { if (layer === root) close(); }, 550);
      } catch (error) {
        setNote(plainError(error), "error");
      } finally {
        saving = false;
        saveBtn.disabled = false;
      }
    });

    nameInput.focus({preventScroll: true});
  }

  Pinkie.profileEditor = Object.freeze({
    open,
    close,
    paintFace,
    resolveAccent,
    presets: PRESETS,
    accents: ACCENTS,
  });
})();
