/**
 * 「新版 Metre（实验性）」灰度开关后端状态。
 *
 * 设计原则：
 * - 默认 OFF，且任何读取异常（文件缺失、JSON 损坏、字段非布尔）一律 fail-closed。
 * - 五个老模式（chat/project/thinking/learning/unlimited）的路由永不受开关影响。
 * - 仅 metre 模式 + 显式开启时才进入新版独立前台 /metre/。
 * - 一键回退等价于 setEnabled(false)，立即生效。
 */

import fs from "node:fs";
import path from "node:path";

export const DEFAULT_METRE_WEB_ENABLED = false;
export const METRE_WEB_ENTRY_PATH = "/metre/";
export const LEGACY_CONTROL_UI_PATH = "/";
export const LEGACY_MODES = Object.freeze(["chat", "project", "thinking", "learning", "unlimited"]);
export const METRE_WEB_FLAG_FILENAME = "metre-web-flag.json";
export const RPC_STATUS = "pinkie.metreWeb.status";
export const RPC_SET = "pinkie.metreWeb.set";

/**
 * 解析某个模式应进入的前台路径。
 * 五老模式与未知模式永远返回旧版控制台 "/"，只有 metre + 显式开启才返回 "/metre/"。
 *
 * @param {{ mode?: string, metreWebEnabled?: boolean }} [options]
 * @returns {string}
 */
export function resolveModeEntryPath({ mode, metreWebEnabled = false } = {}) {
  if (mode === "metre" && metreWebEnabled === true) return METRE_WEB_ENTRY_PATH;
  return LEGACY_CONTROL_UI_PATH;
}

/**
 * 开关状态存储。内存状态为唯一事实来源，可选落盘做重启恢复。
 */
export class MetreWebFlagStore {
  #file;
  #now;
  #enabled = DEFAULT_METRE_WEB_ENABLED;
  #updatedAt = 0;

  /**
   * @param {{ file?: string, now?: () => number }} [options]
   */
  constructor({ file = "", now = () => Date.now() } = {}) {
    this.#file = typeof file === "string" ? file : "";
    this.#now = typeof now === "function" ? now : () => Date.now();
    if (this.#file) this.#load();
  }

  /** 读取磁盘状态；只有 parsed.enabled === true 才开启，其余全部 fail-closed。 */
  #load() {
    try {
      const raw = fs.readFileSync(this.#file, "utf8");
      const parsed = JSON.parse(raw);
      this.#enabled = parsed?.enabled === true;
      this.#updatedAt = Number.isFinite(parsed?.updatedAt) ? parsed.updatedAt : 0;
    } catch {
      this.#enabled = DEFAULT_METRE_WEB_ENABLED;
      this.#updatedAt = 0;
    }
  }

  /** @returns {boolean} */
  isEnabled() {
    return this.#enabled === true;
  }

  /** @returns {{
   *   ok: true, enabled: boolean, defaultEnabled: false, entryPath: string,
   *   legacyPath: string, rollbackAvailable: true, updatedAt: number
   * }} */
  status() {
    const enabled = this.isEnabled();
    return {
      ok: true,
      enabled,
      defaultEnabled: DEFAULT_METRE_WEB_ENABLED,
      entryPath: enabled ? METRE_WEB_ENTRY_PATH : LEGACY_CONTROL_UI_PATH,
      legacyPath: LEGACY_CONTROL_UI_PATH,
      rollbackAvailable: true,
      updatedAt: this.#updatedAt,
    };
  }

  /**
   * 严格布尔开关：true 开启，false 立即关闭回退，其他类型抛 TypeError。
   * @param {boolean} next
   */
  setEnabled(next) {
    if (typeof next !== "boolean") {
      throw new TypeError("enabled 必须为布尔值");
    }
    this.#enabled = next === true;
    this.#updatedAt = this.#now();
    this.#persist();
    return this.status();
  }

  /** 一键回退旧版，等价于 setEnabled(false)。 */
  rollback() {
    return this.setEnabled(false);
  }

  /**
   * 原子写盘：同目录临时文件 + rename。任何失败都清理临时文件且不抛出。
   */
  #persist() {
    if (!this.#file) return;
    let tmp = "";
    try {
      const dir = path.dirname(this.#file);
      fs.mkdirSync(dir, { recursive: true });
      const base = path.basename(this.#file);
      tmp = path.join(dir, `.${base}.${process.pid}.${this.#now()}.tmp`);
      const payload = `${JSON.stringify({ enabled: this.#enabled, updatedAt: this.#updatedAt }, null, 2)}\n`;
      fs.writeFileSync(tmp, payload, "utf8");
      fs.renameSync(tmp, this.#file);
      tmp = "";
    } catch {
      if (tmp) {
        try {
          fs.unlinkSync(tmp);
        } catch {
          // 清理失败也不影响内存状态与调用方。
        }
      }
    }
  }
}

/**
 * 注册网关 RPC：
 * - pinkie.metreWeb.status -> store.status()
 * - pinkie.metreWeb.set    -> 校验 params.enabled 为布尔值后调用 store.setEnabled
 *
 * @param {{ registerGatewayMethod?: Function, registerMethod?: Function, registerSessionMethod?: Function }} api
 * @param {MetreWebFlagStore} store
 * @param {{ registerMethod?: (name: string, handler: Function) => unknown }} [options]
 */
export function registerMetreWebFlagMethods(api, store, options = {}) {
  const register =
    (typeof options.registerMethod === "function" && options.registerMethod) ||
    (typeof api?.registerGatewayMethod === "function" && ((name, handler) => api.registerGatewayMethod(name, handler))) ||
    (typeof api?.registerMethod === "function" && ((name, handler) => api.registerMethod(name, handler))) ||
    (typeof api?.registerSessionMethod === "function" &&
      ((name, handler) => api.registerSessionMethod(name, handler)));

  if (!register) {
    throw new TypeError("缺少可用的 RPC 注册方法");
  }

  const handlers = {
    [RPC_STATUS]: () => store.status(),
    [RPC_SET]: (params) => {
      if (typeof params?.enabled !== "boolean") {
        return { ok: false, error: "参数 enabled 必须为布尔值" };
      }
      return store.setEnabled(params.enabled);
    },
  };

  register(RPC_STATUS, handlers[RPC_STATUS]);
  register(RPC_SET, handlers[RPC_SET]);
  return handlers;
}
