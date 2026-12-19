(() => {
  "use strict";

  const viewerId = "laolao-image-viewer";
  let dispose = null, opener = null;
  const close = (restore = true) => dispose?.(restore);

  const open = (source, alt) => {
    if (!source) return;
    const active = document.activeElement;
    const trigger = document.getElementById(viewerId)?.contains(active) ? opener : active;
    close(false);
    opener = trigger;
    const viewer = document.createElement("div");
    viewer.id = viewerId; viewer.className = "laolao-image-viewer";
    viewer.setAttribute("role", "dialog"); viewer.setAttribute("aria-modal", "true");
    viewer.setAttribute("aria-label", "碧琪的图片放大预览");
    viewer.innerHTML = '<button class="laolao-image-viewer__close" type="button" aria-label="收起图片" title="收起图片">×</button><img class="laolao-image-viewer__image" alt="" />';
    const image = viewer.querySelector("img"), button = viewer.querySelector("button");
    image.src = source; image.alt = alt || "碧琪带来的图片";
    button.addEventListener("click", () => close());
    viewer.addEventListener("click", (event) => { if (event.target === viewer) close(); });

    const focusClose = () => button.focus({preventScroll: true});
    const onKeyDown = (event) => {
      const ownsFocus = viewer.contains(event.target);
      if (event.key === "Escape") {
        if (ownsFocus) { event.preventDefault(); event.stopPropagation(); }
        close();
      } else if (event.key === "Tab" && ownsFocus && !event.altKey && !event.ctrlKey && !event.metaKey) {
        event.preventDefault(); focusClose();
      }
    };
    dispose = (restore) => {
      const returnFocus = restore && viewer.contains(document.activeElement) && trigger?.isConnected;
      document.removeEventListener("keydown", onKeyDown, true);
      viewer.remove(); dispose = opener = null;
      if (returnFocus) trigger.focus?.({preventScroll: true});
    };
    document.addEventListener("keydown", onKeyDown, true);
    document.body.append(viewer);
    focusClose();
    requestAnimationFrame(() => viewer.classList.add("is-open"));
  };

  // 读图小框（laolao-tool-images）点缩略图时直接调用
  window.__laolaoImageViewer = { open, close };

  document.addEventListener("click", (event) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const image = event.target.closest?.(".chat-message-image, .chat-tool-card__preview-image, .cm-image img");
    const source = image && (image.currentSrc || image.src);
    if (!source) return;
    // OpenClaw asks WebKit for a new window; keep the preview inside the app.
    event.preventDefault(); event.stopImmediatePropagation();
    open(source, image.alt);
  }, true);
})();
