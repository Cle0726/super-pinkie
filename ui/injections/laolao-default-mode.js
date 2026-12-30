/* 设置里的“默认模式”：打开软件时进哪个模式。
   只管一个窗口的第一次打开；刷新、切模式、点开某条会话都不动。没选就照旧接着上次。
   本文件同步加载，要赶在主程序（module，后执行）读地址之前把 ?session 放好。 */
(() => {
  "use strict";
  const MODES = ["chat", "project", "thinking", "learning", "unrestricted", "metre"];
  try {
    const url = new URL(window.location.href);
    if (!/^\/chat\/?$/.test(url.pathname) || url.searchParams.get("laolao-dock") === "1") return;
    if (window.sessionStorage.getItem("laolao:opened") === "1") return;
    window.sessionStorage.setItem("laolao:opened", "1");
    const mode = window.localStorage.getItem("laolao:default-mode");
    if (!MODES.includes(mode) || url.searchParams.has("session")) return;
    const prefix = `agent:${mode === "chat" ? "main" : mode}:`;
    const last = window.localStorage.getItem(`laolao:last-session:${mode}`) || "";
    url.searchParams.set("session", last.startsWith(prefix) ? last : `${prefix}main`);
    window.history.replaceState(window.history.state, "", url.href);
    window.localStorage.setItem("laolao:active-mode", mode);
  } catch {
    // 存储读不了就照旧打开，不挡启动。
  }
})();
