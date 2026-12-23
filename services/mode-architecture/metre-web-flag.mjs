/**
 * 「新版 Metre（实验性）」灰度开关后端状态。
 *
 * 设计原则：
 * - 默认 OFF，且任何读取异常（文件缺失、JSON 损坏、字段非布尔）一律 fail-closed。
 * - 五个老模式（chat/project/thinking/learning/unrestricted）的路由永不受开关影响。
 * - 仅 metre 模式 + 显式开启时才进入新版独立前台 /metre/。
 * - 一键回退等价于 setEnabled(false)，立即生效。
 */

import fs from "node:fs";
import path from "node:path";
import { LOCKED_ERROR } from "./metre-lock.mjs";

export const DEFAULT_METRE_WEB_ENABLED = false;
export const METRE_WEB_ENTRY_PATH = "/metre/";
export const LEGACY_CONTROL_UI_PATH = "/";
export const LEGACY_MODES = Object.freeze(["chat", "project", "thinking", "learning", "unrestricted"]);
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
 * 注册网关 RPC（同一实现兼容两种调用方式）：
 * - 真实网关：api.registerGatewayMethod(name, async ({params, respond}) => ... , {scope})；
 *   status 用 operator.read，set 用 operator.admin（与 metre-plan-mode.mjs 一致）。
 * - 旧的直调单测：handlers[RPC_SET]({enabled: true}) 仍同步返回同样结果对象。
 * isLocked 是 metre-lock.mjs 之外的纵深防御：锁定时仅 set 失败，status 始终可读。
 *
 * @param {{ registerGatewayMethod?: Function, registerMethod?: Function, registerSessionMethod?: Function }} api
 * @param {MetreWebFlagStore} store
 * @param {{ registerMethod?: (name: string, handler: Function, options?: object) => unknown,
 *           isLocked?: () => boolean }} [options]
 */
export function registerMetreWebFlagMethods(api, store, options = {}) {
  const isLocked = typeof options.isLocked === "function" ? options.isLocked : () => false;
  const methodOptions = {
    [RPC_STATUS]: { scope: "operator.read" },
    [RPC_SET]: { scope: "operator.admin" },
  };
  const register =
    (typeof options.registerMethod === "function" && options.registerMethod) ||
    (typeof api?.registerGatewayMethod === "function" &&
      ((name, handler, methodOpts) => api.registerGatewayMethod(name, handler, methodOpts))) ||
    (typeof api?.registerMethod === "function" &&
      ((name, handler, methodOpts) => api.registerMethod(name, handler, methodOpts))) ||
    (typeof api?.registerSessionMethod === "function" &&
      ((name, handler, methodOpts) => api.registerSessionMethod(name, handler, methodOpts)));

  if (!register) {
    throw new TypeError("缺少可用的 RPC 注册方法");
  }

  // 直调契约：返回与 respond(true, payload) 相同的 payload；错误仍返回 {ok: false, error}。
  const callStatus = () => store.status();
  const callSet = (params) => {
    if (isLocked() === true) {
      return { ok: false, error: LOCKED_ERROR };
    }
    if (typeof params?.enabled !== "boolean") {
      return { ok: false, error: "参数 enabled 必须为布尔值" };
    }
    return store.setEnabled(params.enabled);
  };

  // 真实网关契约：读 params、写 respond；不把错误对象当作成功 payload 回传。
  // 外层保持同步，旧单测直调 handlers[RPC_SET]({enabled: true}) 仍拿到结果对象；
  // 只在真正的 ({params, respond}) 调用时才走异步 API 兼容路径。
  const gateway = (handler) => (arg) => {
    // 真实网关上下文一定带 respond；普通 params（包括 {enabled: true}）一律直调。
    if (!arg || typeof arg !== "object" || typeof arg.respond !== "function") return handler(arg);
    return Promise.resolve()
      .then(() => handler(arg?.params))
      .then((result) => {
        if (result?.ok === false) {
          arg.respond(false, undefined, { code: "INVALID_REQUEST", message: result.error });
        } else {
          arg.respond(true, result);
        }
      })
      .catch((error) => {
        arg.respond(false, undefined, {
          code: "INVALID_REQUEST",
          message: String(error?.message || error),
        });
      });
  };

  const handlers = {
    [RPC_STATUS]: gateway(callStatus),
    [RPC_SET]: gateway(callSet),
  };

  register(RPC_STATUS, handlers[RPC_STATUS], methodOptions[RPC_STATUS]);
  register(RPC_SET, handlers[RPC_SET], methodOptions[RPC_SET]);
  return handlers;
}

/** 顶层注册器：创建 store 后按真实网关协议注册两个 RPC，返回 {store, handlers} 便于测试。 */
export function registerMetreWebFlag(api, { root = "", isLocked = () => false, now } = {}) {
  const file = root ? path.join(root, METRE_WEB_FLAG_FILENAME) : "";
  const store = new MetreWebFlagStore({ file, ...(now ? { now } : {}) });
  const handlers = registerMetreWebFlagMethods(api, store, { isLocked });
  return { store, handlers };
}
