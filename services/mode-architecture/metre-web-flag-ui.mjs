/**
 * 设置页「新版 Metre（实验性）」开关与一键回退控制器。
 *
 * - 纯 DOM，无框架；所有外部能力通过 deps 显式注入，模块加载零副作用。
 * - 可直接挂载到 `laolao-settings-user.js` 的 `pinkie:settings-engines` / `host.pinkieKit` 插槽。
 * - 初始状态 fail-closed 为 OFF，随后用 RPC 同步真实状态。
 */

import {
  LEGACY_CONTROL_UI_PATH,
  METRE_WEB_ENTRY_PATH,
  RPC_SET,
  RPC_STATUS,
} from "./metre-web-flag.mjs";

export const FLAG_LABEL = "新版 Metre（实验性）";
export const FLAG_DESC =
  "默认关闭。开启后进入新版独立前台（/metre/）；随时可一键关闭并立即回退到原版界面，五个老模式不受影响。";
export const ENABLE_TEXT = "开启新版";
export const ROLLBACK_TEXT = "关闭（回退旧版）";

const STATUS_DEFAULT_TEXT = "当前为旧版界面（默认关闭）";
const STATUS_ENABLED_TEXT = "新版 Metre 已开启（实验性）";
const STATUS_ROLLED_BACK_TEXT = "已回退到原版 Metre 界面";
const STATUS_LOAD_ERROR_TEXT = "无法读取开关状态，已保持默认关闭（旧版界面）";
const STATUS_ACTION_ERROR_TEXT = "操作失败，请稍后重试";

const MOUNTED_HANDLES = new WeakMap();

function pickRowElement(result) {
  if (!result || typeof result !== "object") return null;
  if (typeof result.appendChild === "function") return result;
  if (result.row && typeof result.row.appendChild === "function") return result.row;
  return null;
}

function pickControlContainer(result, fallback) {
  if (result && typeof result === "object") {
    if (result.control && typeof result.control.appendChild === "function") return result.control;
    if (result.controls && typeof result.controls.appendChild === "function") return result.controls;
  }
  return fallback;
}

/**
 * 挂载设置行。
 *
 * @param {HTMLElement} host 挂载宿主（`pinkie:settings-engines` 插槽）
 * @param {{
 *   doc?: Document,
 *   win?: Window,
 *   rpc: (method: string, params?: object) => Promise<object>,
 *   navigate?: (path: string) => void,
 *   getCurrentMode?: () => string,
 *   getCurrentPath?: () => string,
 * }} deps
 */
export function mountMetreWebFlagSetting(host, deps = {}) {
  if (!host || typeof host !== "object") {
    throw new TypeError("缺少设置行挂载宿主");
  }

  const existing = MOUNTED_HANDLES.get(host);
  if (host.dataset?.pkMetreWebFlag === "1" && existing) return existing;

  const doc = deps.doc || globalThis.document;
  if (!doc || typeof doc.createElement !== "function") {
    throw new TypeError("缺少可用的 document");
  }
  const win = deps.win || globalThis;
  const rpc = typeof deps.rpc === "function" ? deps.rpc : async () => ({ ok: false });
  const navigate = typeof deps.navigate === "function" ? deps.navigate : () => {};
  const getCurrentMode = typeof deps.getCurrentMode === "function" ? deps.getCurrentMode : () => "chat";
  const getCurrentPath = typeof deps.getCurrentPath === "function" ? deps.getCurrentPath : () => LEGACY_CONTROL_UI_PATH;

  const state = { enabled: false, busy: false, message: STATUS_DEFAULT_TEXT, destroyed: false };

  // ---- 渲染 ----
  const kit = host.pinkieKit;
  const rowResult = typeof kit?.row === "function" ? kit.row(host, FLAG_LABEL, FLAG_DESC) : null;
  let rowEl = pickRowElement(rowResult);
  let container = rowEl || host;

  if (!rowResult) {
    const row = doc.createElement("div");
    row.className = "pk-metre-web-flag-row";
    const labelEl = doc.createElement("div");
    labelEl.className = "pk-metre-web-flag-label";
    labelEl.textContent = FLAG_LABEL;
    const descEl = doc.createElement("div");
    descEl.className = "pk-metre-web-flag-desc";
    descEl.textContent = FLAG_DESC;
    row.appendChild(labelEl);
    row.appendChild(descEl);
    host.appendChild(row);
    rowEl = row;
    container = row;
  }

  const controls = doc.createElement("div");
  controls.className = "pk-metre-web-flag-controls";
  const target = pickControlContainer(rowResult, container);
  target.appendChild(controls);

  const enableBtn = doc.createElement("button");
  enableBtn.type = "button";
  enableBtn.className = "pk-metre-web-flag-enable";
  enableBtn.textContent = ENABLE_TEXT;
  controls.appendChild(enableBtn);

  const rollbackBtn = doc.createElement("button");
  rollbackBtn.type = "button";
  rollbackBtn.className = "pk-metre-web-flag-rollback";
  rollbackBtn.textContent = ROLLBACK_TEXT;
  controls.appendChild(rollbackBtn);

  const statusEl = doc.createElement("span");
  statusEl.className = "pk-metre-web-flag-status";
  statusEl.setAttribute("role", "status");
  statusEl.setAttribute("aria-live", "polite");
  statusEl.textContent = state.message;
  controls.appendChild(statusEl);

  function setPressed(btn, pressed) {
    if (typeof kit?.setPressed === "function") {
      try {
        kit.setPressed(btn, pressed === true);
        return;
      } catch {
        // 回退到本地 aria 处理，避免宿主实现异常影响页面。
      }
    }
    if (typeof btn.setAttribute === "function") {
      btn.setAttribute("aria-pressed", pressed === true ? "true" : "false");
    }
  }

  function render() {
    setPressed(enableBtn, state.enabled === true);
    setPressed(rollbackBtn, state.enabled !== true);
    enableBtn.disabled = state.busy === true || state.enabled === true;
    // 回退是安全动作：即使已处于旧版也可点击，立即重申关闭状态。
    rollbackBtn.disabled = state.busy === true;
    statusEl.textContent = state.message;
  }

  function announce(text) {
    state.message = text;
    statusEl.textContent = text;
  }

  function normalizeResult(result) {
    if (result && result.ok === false) {
      return { ok: false, error: typeof result.error === "string" ? result.error : "" };
    }
    return { ok: true, value: result };
  }

  // ---- 行为 ----
  async function enable() {
    if (state.destroyed || state.busy) return getState();
    state.busy = true;
    render();
    try {
      const result = normalizeResult(await rpc(RPC_SET, { enabled: true }));
      if (!result.ok) {
        announce(result.error || STATUS_ACTION_ERROR_TEXT);
        return getState();
      }
      state.enabled = true;
      announce(STATUS_ENABLED_TEXT);
      if (getCurrentMode() === "metre") navigate(METRE_WEB_ENTRY_PATH);
    } catch {
      announce(STATUS_ACTION_ERROR_TEXT);
    } finally {
      state.busy = false;
      render();
    }
    return getState();
  }

  async function rollback() {
    if (state.destroyed || state.busy) return getState();
    state.busy = true;
    render();
    try {
      const result = normalizeResult(await rpc(RPC_SET, { enabled: false }));
      if (!result.ok) {
        announce(result.error || STATUS_ACTION_ERROR_TEXT);
        return getState();
      }
      state.enabled = false;
      announce(STATUS_ROLLED_BACK_TEXT);
      if (getCurrentPath() === METRE_WEB_ENTRY_PATH || getCurrentMode() === "metre") {
        navigate(LEGACY_CONTROL_UI_PATH);
      }
    } catch {
      announce(STATUS_ACTION_ERROR_TEXT);
    } finally {
      state.busy = false;
      render();
    }
    return getState();
  }

  async function refresh() {
    if (state.destroyed) return getState();
    try {
      const result = normalizeResult(await rpc(RPC_STATUS, {}));
      if (!result.ok) {
        state.enabled = false;
        announce(STATUS_LOAD_ERROR_TEXT);
        render();
        return getState();
      }
      state.enabled = result.value?.enabled === true;
      announce(state.enabled ? STATUS_ENABLED_TEXT : STATUS_DEFAULT_TEXT);
    } catch {
      state.enabled = false;
      announce(STATUS_LOAD_ERROR_TEXT);
    }
    render();
    return getState();
  }

  function getState() {
    return {
      enabled: state.enabled === true,
      busy: state.busy === true,
      message: state.message,
      destroyed: state.destroyed === true,
    };
  }

  function onEnableClick() {
    enable();
  }

  function onRollbackClick() {
    rollback();
  }

  enableBtn.addEventListener("click", onEnableClick);
  rollbackBtn.addEventListener("click", onRollbackClick);

  const handle = {
    refresh,
    enable,
    rollback,
    getState,
    destroy() {
      if (state.destroyed) return;
      state.destroyed = true;
      enableBtn.removeEventListener?.("click", onEnableClick);
      rollbackBtn.removeEventListener?.("click", onRollbackClick);
      controls.remove?.();
      if (rowEl) rowEl.remove?.();
      if (host.dataset) delete host.dataset.pkMetreWebFlag;
      if (MOUNTED_HANDLES.get(host) === handle) MOUNTED_HANDLES.delete(host);
    },
  };

  MOUNTED_HANDLES.set(host, handle);
  if (host.dataset) host.dataset.pkMetreWebFlag = "1";

  render();

  // 初始 fail-closed 为 OFF，异步同步真实状态（不阻塞挂载、不触发导航）。
  refresh();

  // 保持 win 引用以防未来宿主需要，同时避免未使用告警。
  void win;

  return handle;
}
