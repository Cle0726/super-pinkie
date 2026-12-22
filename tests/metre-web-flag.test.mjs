import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

import {
  DEFAULT_METRE_WEB_ENABLED,
  LEGACY_CONTROL_UI_PATH,
  LEGACY_MODES,
  METRE_WEB_ENTRY_PATH,
  METRE_WEB_FLAG_FILENAME,
  RPC_SET,
  RPC_STATUS,
  MetreWebFlagStore,
  registerMetreWebFlag,
  registerMetreWebFlagMethods,
  resolveModeEntryPath,
} from "../services/mode-architecture/metre-web-flag.mjs";

import { LOCKED_ERROR, MetreLock } from "../services/mode-architecture/metre-lock.mjs";
const REPO_ROOT = fileURLToPath(new URL("..", import.meta.url));

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "pk-metre-web-flag-"));
}

function cleanup(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    // 忽略清理失败。
  }
}

function writeFlagFile(dir, payload) {
  const file = path.join(dir, METRE_WEB_FLAG_FILENAME);
  fs.writeFileSync(file, typeof payload === "string" ? payload : JSON.stringify(payload), "utf8");
  return file;
}

function listTmpFiles(dir) {
  return fs.readdirSync(dir).filter((name) => name.endsWith(".tmp"));
}
// ---------------------------------------------------------------------------
// 常量与默认 OFF 契约
// ---------------------------------------------------------------------------

test("DEFAULT_METRE_WEB_ENABLED 严格为 false（默认 OFF）", () => {
  assert.equal(DEFAULT_METRE_WEB_ENABLED, false);
});

test("路径与文件名常量符合契约", () => {
  assert.equal(METRE_WEB_ENTRY_PATH, "/metre/");
  assert.equal(LEGACY_CONTROL_UI_PATH, "/");
  assert.equal(METRE_WEB_FLAG_FILENAME, "metre-web-flag.json");
});

test("LEGACY_MODES 冻结且恰好包含五个老模式", () => {
  assert.ok(Object.isFrozen(LEGACY_MODES));
  assert.deepEqual([...LEGACY_MODES], ["chat", "project", "thinking", "learning", "unrestricted"]);
});

test("RPC 名称常量正确", () => {
  assert.equal(RPC_STATUS, "pinkie.metreWeb.status");
  assert.equal(RPC_SET, "pinkie.metreWeb.set");
});

test("空目录下 Store 默认 fail-closed 为 false", () => {
  const dir = tmpDir();
  try {
    const store = new MetreWebFlagStore({ file: path.join(dir, METRE_WEB_FLAG_FILENAME) });
    assert.equal(store.isEnabled(), false);
    const status = store.status();
    assert.equal(status.ok, true);
    assert.equal(status.enabled, false);
    assert.equal(status.defaultEnabled, false);
    assert.equal(status.entryPath, "/");
    assert.equal(status.legacyPath, "/");
    assert.equal(status.rollbackAvailable, true);
    assert.equal(status.updatedAt, 0);
  } finally {
    cleanup(dir);
  }
});

test("不提供 file 时 Store 完全内存运行且默认 OFF", () => {
  const store = new MetreWebFlagStore();
  assert.equal(store.isEnabled(), false);
  assert.deepEqual(store.setEnabled(true).entryPath, "/metre/");
  assert.equal(store.rollback().enabled, false);
});

test("损坏 JSON 文件 fail-closed 为 false", () => {
  const dir = tmpDir();
  try {
    const file = writeFlagFile(dir, "{not-json");
    const store = new MetreWebFlagStore({ file });
    assert.equal(store.isEnabled(), false);
  } finally {
    cleanup(dir);
  }
});

test("enabled 为非布尔字符串 \"true\" 时 fail-closed 为 false", () => {
  const dir = tmpDir();
  try {
    const store = new MetreWebFlagStore({ file: writeFlagFile(dir, { enabled: "true" }) });
    assert.equal(store.isEnabled(), false);
  } finally {
    cleanup(dir);
  }
});

test("enabled 为数字 1 时 fail-closed 为 false", () => {
  const dir = tmpDir();
  try {
    const store = new MetreWebFlagStore({ file: writeFlagFile(dir, { enabled: 1 }) });
    assert.equal(store.isEnabled(), false);
  } finally {
    cleanup(dir);
  }
});

test("enabled 为空对象或 null 时 fail-closed 为 false", () => {
  const dir = tmpDir();
  try {
    const storeA = new MetreWebFlagStore({ file: writeFlagFile(dir, { enabled: {} }) });
    assert.equal(storeA.isEnabled(), false);
    const storeB = new MetreWebFlagStore({ file: writeFlagFile(dir, { enabled: null }) });
    assert.equal(storeB.isEnabled(), false);
    const storeC = new MetreWebFlagStore({ file: writeFlagFile(dir, null) });
    assert.equal(storeC.isEnabled(), false);
  } finally {
    cleanup(dir);
  }
});

test("文件中 enabled 严格为 false 时保持关闭", () => {
  const dir = tmpDir();
  try {
    const store = new MetreWebFlagStore({ file: writeFlagFile(dir, { enabled: false }) });
    assert.equal(store.isEnabled(), false);
  } finally {
    cleanup(dir);
  }
});

// ---------------------------------------------------------------------------
// 原子持久化与重启恢复
// ---------------------------------------------------------------------------

test("setEnabled(true) 原子写盘后新 Store 读回 true", () => {
  const dir = tmpDir();
  try {
    const file = path.join(dir, METRE_WEB_FLAG_FILENAME);
    const store = new MetreWebFlagStore({ file, now: () => 111 });
    const status = store.setEnabled(true);
    assert.equal(status.enabled, true);
    assert.equal(status.entryPath, "/metre/");
    assert.equal(status.updatedAt, 111);

    const reloaded = new MetreWebFlagStore({ file });
    assert.equal(reloaded.isEnabled(), true);
    assert.equal(reloaded.status().entryPath, "/metre/");
  } finally {
    cleanup(dir);
  }
});

test("rollback() 立即关闭并持久化 false，且无 .tmp 残留", () => {
  const dir = tmpDir();
  try {
    const file = path.join(dir, METRE_WEB_FLAG_FILENAME);
    const store = new MetreWebFlagStore({ file });
    store.setEnabled(true);
    const status = store.rollback();
    assert.equal(status.enabled, false);
    assert.equal(status.entryPath, "/");
    assert.equal(new MetreWebFlagStore({ file }).isEnabled(), false);
    assert.deepEqual(listTmpFiles(dir), []);
  } finally {
    cleanup(dir);
  }
});

test("重复写盘不产生 .tmp 残留", () => {
  const dir = tmpDir();
  try {
    const file = path.join(dir, METRE_WEB_FLAG_FILENAME);
    const store = new MetreWebFlagStore({ file });
    for (let i = 0; i < 5; i += 1) {
      store.setEnabled(i % 2 === 0);
    }
    assert.deepEqual(listTmpFiles(dir), []);
    assert.equal(store.isEnabled(), true);
  } finally {
    cleanup(dir);
  }
});

test("setEnabled 传非布尔值抛 TypeError", () => {
  const store = new MetreWebFlagStore();
  for (const bad of ["true", 1, 0, null, undefined, {}, []]) {
    assert.throws(() => store.setEnabled(bad), TypeError);
  }
  assert.equal(store.isEnabled(), false);
});

test("写盘失败不崩溃，内存状态仍然生效", () => {
  const dir = tmpDir();
  try {
    const blocker = path.join(dir, "blocker");
    fs.writeFileSync(blocker, "x", "utf8");
    const store = new MetreWebFlagStore({ file: path.join(blocker, METRE_WEB_FLAG_FILENAME) });
    assert.doesNotThrow(() => store.setEnabled(true));
    assert.equal(store.isEnabled(), true);
    assert.doesNotThrow(() => store.rollback());
    assert.equal(store.isEnabled(), false);
  } finally {
    cleanup(dir);
  }
});

test("status() 始终报告回退可用", () => {
  const store = new MetreWebFlagStore();
  assert.equal(store.status().rollbackAvailable, true);
  store.setEnabled(true);
  assert.equal(store.status().rollbackAvailable, true);
  assert.equal(store.status().legacyPath, "/");
});

// ---------------------------------------------------------------------------
// 五老模式零影响回归
// ---------------------------------------------------------------------------

test("五老模式在开关 OFF 时永远路由到 \"/\"", () => {
  for (const mode of LEGACY_MODES) {
    assert.equal(resolveModeEntryPath({ mode, metreWebEnabled: false }), "/", `mode=${mode}`);
  }
});

test("五老模式在开关 ON 时依然永远路由到 \"/\"（严禁影响）", () => {
  for (const mode of LEGACY_MODES) {
    assert.equal(resolveModeEntryPath({ mode, metreWebEnabled: true }), "/", `mode=${mode}`);
  }
});

test("未知模式无论开关都返回 \"/\"", () => {
  for (const metreWebEnabled of [false, true]) {
    assert.equal(resolveModeEntryPath({ mode: "unknown-mode", metreWebEnabled }), "/");
    assert.equal(resolveModeEntryPath({ mode: undefined, metreWebEnabled }), "/");
    assert.equal(resolveModeEntryPath({}, { metreWebEnabled }), "/");
  }
});

test("仅 metre 模式 + enabled === true 才进入 /metre/", () => {
  assert.equal(resolveModeEntryPath({ mode: "metre", metreWebEnabled: true }), "/metre/");
  assert.equal(resolveModeEntryPath({ mode: "metre", metreWebEnabled: false }), "/");
  assert.equal(resolveModeEntryPath({ mode: "metre" }), "/");
  assert.equal(resolveModeEntryPath({ mode: "metre", metreWebEnabled: "true" }), "/");
  assert.equal(resolveModeEntryPath({ mode: "metre", metreWebEnabled: 1 }), "/");
});

test("resolveModeEntryPath 无参数时默认 OFF 且返回 \"/\"", () => {
  assert.equal(resolveModeEntryPath(), "/");
});

// ---------------------------------------------------------------------------
// RPC 契约
// ---------------------------------------------------------------------------

function makeApi() {
  const methods = new Map();
  return {
    methods,
    registerGatewayMethod(name, handler) {
      methods.set(name, handler);
    },
  };
}

test("registerMetreWebFlagMethods 注册两个网关 RPC", () => {
  const api = makeApi();
  const store = new MetreWebFlagStore();
  registerMetreWebFlagMethods(api, store);
  assert.deepEqual([...api.methods.keys()].sort(), [RPC_SET, RPC_STATUS].sort());
});

test("status RPC 返回默认 OFF 状态", () => {
  const api = makeApi();
  const store = new MetreWebFlagStore();
  registerMetreWebFlagMethods(api, store);
  const status = api.methods.get(RPC_STATUS)({});
  assert.equal(status.enabled, false);
  assert.equal(status.entryPath, "/");
  assert.equal(status.defaultEnabled, false);
});

test("set RPC 正常开启与关闭", () => {
  const api = makeApi();
  const store = new MetreWebFlagStore();
  registerMetreWebFlagMethods(api, store);
  const set = api.methods.get(RPC_SET);

  const on = set({ enabled: true });
  assert.equal(on.ok, true);
  assert.equal(on.enabled, true);
  assert.equal(on.entryPath, "/metre/");

  const off = set({ enabled: false });
  assert.equal(off.ok, true);
  assert.equal(off.enabled, false);
  assert.equal(off.entryPath, "/");
});

test("set RPC 非法参数返回中文错误且不改变状态", () => {
  const api = makeApi();
  const store = new MetreWebFlagStore();
  registerMetreWebFlagMethods(api, store);
  const set = api.methods.get(RPC_SET);

  for (const params of [undefined, {}, { enabled: "true" }, { enabled: 1 }, { enabled: null }]) {
    const result = set(params);
    assert.deepEqual(result, { ok: false, error: "参数 enabled 必须为布尔值" });
  }
  assert.equal(store.isEnabled(), false);
});

test("支持通过 options.registerMethod 注入注册器", () => {
  const store = new MetreWebFlagStore();
  const methods = new Map();
  registerMetreWebFlagMethods({}, store, {
    registerMethod(name, handler) {
      methods.set(name, handler);
    },
  });
  assert.equal(methods.size, 2);
  assert.equal(methods.get(RPC_SET)({ enabled: true }).enabled, true);
});

test("缺少注册方法时抛 TypeError", () => {
  assert.throws(() => registerMetreWebFlagMethods({}, new MetreWebFlagStore()), TypeError);
});
// ---------------------------------------------------------------------------
// 真实浏览器注入脚本（ui/injections/laolao-metre-web-flag.js）的 VM 测试台
// ---------------------------------------------------------------------------

const FLAG_JS = fs.readFileSync(path.join(REPO_ROOT, "ui/injections/laolao-metre-web-flag.js"), "utf8");
const SETTINGS_JS = fs.readFileSync(path.join(REPO_ROOT, "ui/injections/laolao-settings-user.js"), "utf8");
const FLAG_LABEL = "新版 Metre（实验性）";
const FLAG_DESC = "默认关闭。开启后进入新版独立前台（/metre/）；随时可一键关闭并立即回退到原版界面，五个老模式不受影响。";
const ENABLE_TEXT = "开启新版";
const ROLLBACK_TEXT = "关闭（回退旧版）";

function flush() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/** 够真实脚本用的最小 DOM：createElement / append / dataset / 事件 / 查询。 */
function fakeDom({mode = "chat", pathname = "/"} = {}) {
  const listeners = new Map();
  const all = [];
  const docEl = {attrs: {"data-laolao-mode": mode}, getAttribute(name) { return name in this.attrs ? this.attrs[name] : null; }};
  const makeNode = (tag) => {
    const ownListeners = new Map();
    const node = {
      tagName: String(tag).toUpperCase(),
      children: [],
      parentNode: null,
      attrs: Object.create(null),
      dataset: Object.create(null),
      className: "",
      textContent: "",
      type: "",
      disabled: false,
      classList: {toggle() {}},
      append(child) {
        if (child.parentNode) child.parentNode.removeChild(child);
        child.parentNode = node;
        node.children.push(child);
        return child;
      },appendChild(child) { return node.append(child); },
      removeChild(child) {
        const idx = node.children.indexOf(child);
        if (idx >= 0) node.children.splice(idx, 1);
        child.parentNode = null;
        return child;
      },
      remove() { if (node.parentNode) node.parentNode.removeChild(node); },
      setAttribute(name, value) { node.attrs[name] = String(value); },
      getAttribute(name) { return name in node.attrs ? node.attrs[name] : null; },
      addEventListener(type, fn) {
        if (!ownListeners.has(type)) ownListeners.set(type, new Set());
        ownListeners.get(type).add(fn);
      },
      dispatchEvent(event) { for (const fn of ownListeners.get(event.type) || []) fn(event); },
      click() { if (!node.disabled) node.dispatchEvent({type: "click", target: node}); },
      find(predicate) {
        for (const child of node.children) {
          if (predicate(child)) return child;
          const nested = child.find?.(predicate);
          if (nested) return nested;
        }
        return null;
      },
      findAll(predicate, out = []) {
        for (const child of node.children) {
          if (predicate(child)) out.push(child);
          child.findAll?.(predicate, out);
        }
        return out;
      },
    };
    all.push(node);
    return node;
  };
  const doc = {
    documentElement: docEl,
    createElement: makeNode,
    createTextNode: (text) => ({nodeType: 3, nodeValue: String(text)}),
    querySelectorAll(selector) {
      if (selector !== ".pinkie-user-settings__engines") return [];
      return all.filter((node) => node.className === "pinkie-user-settings__engines");
    },
  };
  const navigations = [];
  const location = {
    pathname,
    assign(target) { navigations.push(target); },
  };
  const win = {
    location,
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    dispatch(type, event) { for (const fn of listeners.get(type) || []) fn(event); },
    listenerTypes() { return [...listeners.keys()]; },
  };
  return {doc, win, navigations, all, makeNode, docEl};
}

/** 复刻 laolao-settings-user.js 的 pinkieKit = {row, setPressed} 插槽契约。 */
function makeSettingsHost(env) {
  const host = env.makeNode("div");
  host.className = "pinkie-user-settings__engines";
  host.pinkieKit = {
    row(parent, title, hint) {
      const item = env.makeNode("div");
      item.className = "pinkie-user-settings__row";
      const titleNode = env.makeNode("span");
      titleNode.textContent = title;
      item.append(titleNode);
      if (hint) {
        const hintNode = env.makeNode("span");
        hintNode.textContent = hint;
        item.append(hintNode);
      }
      const control = env.makeNode("div");
      control.className = "pinkie-user-settings__row-control";
      item.append(control);
      parent.append(item);
      return {item, control};
    },
    setPressed(node, pressed) {
      node.setAttribute("aria-pressed", pressed === true ? "true" : "false");
    },
  };
  return host;
}

/**
 * 在 node:vm 里跑真实注入脚本。order="before" 时脚本先执行、再建 DOM / 派发事件；
 * order="after" 时 DOM 先存在、脚本执行时靠 querySelectorAll 补挂。
 */
async function bootFlag(options = {}) {
  const env = fakeDom(options);
  const calls = [];
  const responses = options.responses || (() => ({ok: true, enabled: false}));
  env.win.__laolaoSidebar = {
    gwRequest: async (method, params, timeout) => {
      calls.push(JSON.parse(JSON.stringify({method, params, timeout})));
      return responses(method, params);
    },
  };
  const host = makeSettingsHost(env);
  if (options.order !== "after") {
    vm.runInNewContext(FLAG_JS, {window: env.win, document: env.doc, console});
    env.win.dispatch("pinkie:settings-engines", {detail: {host}});
  } else {
    env.doc.querySelector = () => host;
    vm.runInNewContext(FLAG_JS, {window: env.win, document: env.doc, console});
  }
  await flush();
  const button = (text) => host.find((node) => node.tagName === "BUTTON" && node.textContent === text);
  const status = host.find((node) => node.dataset.pkMetreWebStatus === "1");
  const controls = host.find((node) => node.dataset.pkMetreWebControls === "1");
  return {env, host, calls, button, status, controls};
}

// ---------------------------------------------------------------------------
// 真实设置页注入：两种加载顺序、幂等、fail-closed 状态同步
// ---------------------------------------------------------------------------

for (const order of ["before", "after"]) {
  test(`真实注入脚本在 ${order} 加载顺序下都能挂进「连接」卡片`, async () => {
    const {host, calls, button, status, controls} = await bootFlag({order});
    assert.equal(host.dataset.pkMetreWebFlag, "1");
    assert.ok(host.find((node) => node.textContent === FLAG_LABEL));
    assert.ok(host.find((node) => node.textContent === FLAG_DESC));
    assert.equal(controls.className, "pinkie-user-settings__segments");
    assert.equal(controls.parentNode.className, "pinkie-user-settings__row-control");
    for (const [text, action, aria] of [
      [ENABLE_TEXT, "enable", "开启新版 Metre（实验性）"],
      [ROLLBACK_TEXT, "rollback", "关闭新版 Metre 并回退旧版"],
    ]) {
      const btn = button(text);
      assert.ok(btn, `缺少按钮 ${text}`);
      assert.equal(btn.type, "button");
      assert.equal(btn.className, "pinkie-user-settings__choice");
      assert.equal(btn.dataset.pkMetreWebAction, action);
      assert.equal(btn.getAttribute("aria-label"), aria);
    }
    assert.equal(status.tagName, "P");
    assert.equal(status.className, "pinkie-user-settings__soft-note");
    assert.equal(status.getAttribute("role"), "status");
    assert.equal(status.getAttribute("aria-live"), "polite");
    assert.equal(status.textContent, "当前为旧版界面（默认关闭）");
    assert.deepEqual(calls, [JSON.parse(JSON.stringify({method: RPC_STATUS, params: {}, timeout: 8000}))]);
    assert.equal(button(ENABLE_TEXT).getAttribute("aria-pressed"), "false");
    assert.equal(button(ROLLBACK_TEXT).getAttribute("aria-pressed"), "true");
  });
}

test("派发两次 pinkie:settings-engines 不会重复渲染行、按钮或重复读状态", async () => {
  const env = fakeDom();
  const calls = [];
  env.win.__laolaoSidebar = {gwRequest: async (method, params) => { calls.push(method); return {ok: true, enabled: false}; }};
  const host = makeSettingsHost(env);
  vm.runInNewContext(FLAG_JS, {window: env.win, document: env.doc, console});
  env.win.dispatch("pinkie:settings-engines", {detail: {host}});
  env.win.dispatch("pinkie:settings-engines", {detail: {host}});
  env.win.dispatch("pinkie:settings-engines", {detail: {host}});
  await flush();
  assert.equal(host.children.length, 2);
  assert.equal(host.findAll((node) => node.tagName === "BUTTON").length, 2);
  assert.equal(host.findAll((node) => node.dataset.pkMetreWebStatus === "1").length, 1);
  assert.deepEqual(calls, [RPC_STATUS]);
});

test("非设置宿主或缺 pinkieKit 时静默跳过，不留半截 UI", async () => {
  const env = fakeDom();
  vm.runInNewContext(FLAG_JS, {window: env.win, document: env.doc, console});
  env.win.dispatch("pinkie:settings-engines", {detail: {}});
  env.win.dispatch("pinkie:settings-engines", {detail: {host: {dataset: {}, pinkieKit: {}}}});
  await flush();
  assert.equal(env.all.length, 0);
  assert.deepEqual(env.win.listenerTypes(), ["pinkie:settings-engines"]);
});

test("同步状态 enabled=true 时切到已开启文案与按下态；false 时保持默认关闭", async () => {
  for (const [enabled, message, pressed] of [
    [true, "新版 Metre 已开启（实验性）", "true"],
    [false, "当前为旧版界面（默认关闭）", "false"],
  ]) {
    const {button, status, env} = await bootFlag({responses: () => ({ok: true, enabled})});
    assert.equal(status.textContent, message);
    assert.equal(button(ENABLE_TEXT).getAttribute("aria-pressed"), pressed);
    assert.equal(button(ROLLBACK_TEXT).getAttribute("aria-pressed"), pressed === "true" ? "false" : "true");
    assert.deepEqual(env.navigations, []);
  }
});

test("首次读取未完成时提示读取中，两项均不选中，确认后才显示真实开关", async () => {
  for (const order of ["before", "after"]) {
    for (const enabled of [true, false]) {
      const read = Promise.withResolvers();
      const {button, calls, env, status} = await bootFlag({order, responses: () => read.promise});
      assert.equal(status.textContent, "正在读取开关状态…");
      for (const text of [ENABLE_TEXT, ROLLBACK_TEXT]) {
        assert.equal(button(text).getAttribute("aria-pressed"), "false");
        assert.equal(button(text).disabled, false);
      }
      read.resolve({ok: true, enabled});
      await flush();
      assert.equal(status.textContent, enabled ? "新版 Metre 已开启（实验性）" : "当前为旧版界面（默认关闭）");
      assert.equal(button(ENABLE_TEXT).getAttribute("aria-pressed"), String(enabled));
      assert.equal(button(ROLLBACK_TEXT).getAttribute("aria-pressed"), String(!enabled));
      assert.deepEqual(calls.map((entry) => entry.method), [RPC_STATUS]);
      assert.deepEqual(env.navigations, []);
    }
  }
});

test("状态读取抛错、ok:false、null、非布尔 enabled 时不伪造已确认状态", async () => {
  const bad = [
    () => Promise.reject(new Error("boom")),
    () => ({ok: false, error: "后端暂不可用"}),
    () => null,
    () => ({ok: true, enabled: "true"}),
    () => ({ok: true, enabled: 1}),
    () => ({ok: true}),
  ];
  for (const responses of bad) {
    const {button, status, env} = await bootFlag({responses});
    assert.equal(status.textContent, "无法读取开关状态，当前状态未确认");
    assert.equal(button(ENABLE_TEXT).getAttribute("aria-pressed"), "false");
    assert.equal(button(ROLLBACK_TEXT).getAttribute("aria-pressed"), "false");
    assert.deepEqual(env.navigations, []);
  }
});

test("RPC 未连上时提示状态未确认，不抛到页面", async () => {
  const env = fakeDom();
  const host = makeSettingsHost(env);
  vm.runInNewContext(FLAG_JS, {window: env.win, document: env.doc, console});
  env.win.dispatch("pinkie:settings-engines", {detail: {host}});
  await flush();
  const status = host.find((node) => node.dataset.pkMetreWebStatus === "1");
  assert.equal(status.textContent, "无法读取开关状态，当前状态未确认");
  for (const btn of host.findAll((node) => node.tagName === "BUTTON")) {
    assert.equal(btn.getAttribute("aria-pressed"), "false");
  }
});

// ---------------------------------------------------------------------------
// 开启 / 一键回退 / 错误 / 忙重入
// ---------------------------------------------------------------------------

test("开启新版调用 set(true)，仅 data-laolao-mode=metre 时跳 /metre/", async () => {
  const {button, calls, env, status} = await bootFlag({
    mode: "metre",
    responses: (method, params) => method === RPC_STATUS ? {ok: true, enabled: false} : {ok: true, enabled: params.enabled},
  });
  button(ENABLE_TEXT).click();
  await flush();
  assert.equal(calls.find((c) => c.method === RPC_SET)?.params?.enabled, true);
  assert.deepEqual(env.navigations, ["/metre/"]);
  assert.equal(status.textContent, "新版 Metre 已开启（实验性）");
  assert.equal(button(ENABLE_TEXT).getAttribute("aria-pressed"), "true");
});

test("五个老模式开启成功也绝不跳到 /metre/", async () => {
  for (const mode of LEGACY_MODES) {
    const {button, env, calls} = await bootFlag({
      mode,
      responses: (method, params) => method === RPC_STATUS ? {ok: true, enabled: false} : {ok: true, enabled: params.enabled},
    });
    button(ENABLE_TEXT).click();
    await flush();
    assert.ok(calls.some((c) => c.method === RPC_SET && c.params.enabled === true), `mode=${mode}`);
    assert.deepEqual(env.navigations, [], `mode=${mode}`);
  }
});

for (const pathname of ["/metre/", "/metre/index.html"]) {
  test(`一键回退从 ${pathname} 立即导航到 /，无需二次确认`, async () => {
    const {button, calls, env, status} = await bootFlag({
      mode: "metre", pathname,
      responses: (method, params) => method === RPC_STATUS
        ? {ok: true, enabled: true}
        : {ok: true, enabled: params.enabled},
    });
    assert.equal(button(ENABLE_TEXT).getAttribute("aria-pressed"), "true");
    assert.equal(button(ROLLBACK_TEXT).getAttribute("aria-pressed"), "false");
    button(ROLLBACK_TEXT).click();
    await flush();
    assert.equal(calls.find((c) => c.method === RPC_SET)?.params?.enabled, false);
    assert.deepEqual(env.navigations, ["/"]);
    assert.equal(status.textContent, "已回退到原版 Metre 界面");
    assert.equal(button(ROLLBACK_TEXT).getAttribute("aria-pressed"), "true");
  });
}

test("旧版路径点击回退重申关闭状态但不重复导航", async () => {
  const {button, env, calls} = await bootFlag({pathname: "/", responses: () => ({ok: true, enabled: false})});
  button(ROLLBACK_TEXT).click();
  await flush();
  assert.equal(calls.filter((c) => c.method === RPC_SET).length, 1);
  assert.deepEqual(env.navigations, []);
});

test("锁拒绝时保持原状态、显示错误文案、不导航", async () => {
  const error = "Metre 已锁定，请在设置里解锁后再试";
  const {button, calls, env, status} = await bootFlag({
    mode: "metre", pathname: "/metre/",
    responses: (method) => method === RPC_STATUS
      ? {ok: true, enabled: false}
      : {ok: false, error},
  });
  button(ENABLE_TEXT).click();
  await flush();
  assert.equal(status.textContent, error);
  assert.equal(button(ENABLE_TEXT).getAttribute("aria-pressed"), "false");
  assert.deepEqual(env.navigations, []);
  button(ROLLBACK_TEXT).click();
  await flush();
  assert.equal(calls.filter((c) => c.method === RPC_SET).length, 2);
  assert.equal(status.textContent, error);
  assert.deepEqual(env.navigations, []);
});

test("set 抛错或 enabled 非预期时保持原状态，显示错误且不导航", async () => {
  for (const responses of [
    (method) => method === RPC_STATUS ? {ok: true, enabled: false} : Promise.reject(new Error("断线了")),
    (method, params) => method === RPC_STATUS ? {ok: true, enabled: false} : {ok: true, enabled: !params.enabled},
    () => ({ok: false}),
  ]) {
    const {button, env, status} = await bootFlag({mode: "metre", responses});
    button(ENABLE_TEXT).click();
    await flush();
    assert.equal(button(ENABLE_TEXT).getAttribute("aria-pressed"), "false");
    assert.ok(status.textContent === "操作失败，请稍后重试" || status.textContent === "断线了", status.textContent);
    assert.deepEqual(env.navigations, []);
  }
});

for (const next of [true, false]) {
  test(`初始状态晚于${next ? "开启" : "回退"}成功返回，不能覆盖按下态或提示`, async () => {
    for (const late of ["value", "malformed", "reject"]) {
      const read = Promise.withResolvers();
      const {button, calls, env, status} = await bootFlag({
        responses: (method, params) => method === RPC_STATUS ? read.promise : {ok: true, enabled: params.enabled},
      });
      button(next ? ENABLE_TEXT : ROLLBACK_TEXT).click();
      await flush();
      const message = next ? "新版 Metre 已开启（实验性）" : "已回退到原版 Metre 界面";
      assert.equal(status.textContent, message);
      if (late === "reject") read.reject(new Error("超时"));
      else read.resolve(late === "value" ? {ok: true, enabled: !next} : null);
      await flush();
      assert.equal(status.textContent, message);
      assert.equal(button(ENABLE_TEXT).getAttribute("aria-pressed"), String(next));
      assert.equal(button(ROLLBACK_TEXT).getAttribute("aria-pressed"), String(!next));
      assert.deepEqual(calls.map((entry) => entry.method), [RPC_STATUS, RPC_SET]);
      assert.deepEqual(env.navigations, []);
    }
  });
}

test("回退失败仍采纳首次读取的真实按下态，且不丢失操作错误", async () => {
  for (const readFirst of [true, false]) {
    const read = Promise.withResolvers();
    const write = Promise.withResolvers();
    const {button, env, status} = await bootFlag({
      responses: (method) => method === RPC_STATUS ? read.promise : write.promise,
    });
    button(ROLLBACK_TEXT).click();
    const answer = () => read.resolve({ok: true, enabled: true});
    const fail = () => write.resolve({ok: false, error: "回退失败"});
    (readFirst ? answer : fail)();
    await flush();
    if (!readFirst) {
      assert.equal(status.textContent, "回退失败");
      assert.equal(button(ENABLE_TEXT).getAttribute("aria-pressed"), "false");
      assert.equal(button(ROLLBACK_TEXT).getAttribute("aria-pressed"), "false");
    }
    (readFirst ? fail : answer)();
    await flush();
    assert.equal(button(ENABLE_TEXT).getAttribute("aria-pressed"), "true");
    assert.equal(button(ROLLBACK_TEXT).getAttribute("aria-pressed"), "false");
    assert.equal(status.textContent, "回退失败");
    assert.deepEqual(env.navigations, []);
  }
});

test("RPC 在飞行中时两个按钮禁用，重复点击只发一次 set", async () => {
  let resolveSet;
  const pending = new Promise((resolve) => { resolveSet = resolve; });
  const {button, calls, env} = await bootFlag({
    responses: (method) => method === RPC_STATUS ? {ok: true, enabled: false} : pending,
  });
  const enable = button(ENABLE_TEXT);
  const rollback = button(ROLLBACK_TEXT);
  enable.click();
  enable.click();
  rollback.click();
  assert.equal(enable.disabled, true);
  assert.equal(rollback.disabled, true);
  assert.equal(calls.filter((c) => c.method === RPC_SET).length, 1);
  resolveSet({ok: true, enabled: true});
  await flush();
  assert.equal(enable.disabled, false);
  assert.equal(rollback.disabled, false);
  assert.equal(calls.filter((c) => c.method === RPC_SET).length, 1);
  assert.deepEqual(env.navigations, []);
});

// ---------------------------------------------------------------------------
// 真设置页插槽 + 真后端 + 真 MetreLock 端到端
// ---------------------------------------------------------------------------

test("真实设置页插槽源码含 engines / pinkieKit / 事件派发，脚本代码卫生达标", () => {
  assert.match(SETTINGS_JS, /pinkie-user-settings__engines/);
  assert.match(SETTINGS_JS, /pinkieKit\s*=\s*\{\s*row\s*,\s*setPressed\s*\}/);
  assert.match(SETTINGS_JS, /new CustomEvent\("pinkie:settings-engines",\s*\{detail:\s*\{host: enginesHost\}\}\)/);
  assert.equal(new TextEncoder().encode(FLAG_JS).length, Buffer.byteLength(FLAG_JS, "utf8"));
  assert.doesNotMatch(FLAG_JS, /\0/);
  assert.ok(FLAG_JS.split("\n").length < 250);
  for (const pattern of [/!important/i, /MutationObserver/, /\.observe\(/, /setInterval/,
    /window\.__[A-Za-z0-9_$]*\s*=/, /globalThis\.__/, /Object\.defineProperty\(window/,
    /window\[["'][_][_]/, /\?v=(?!@hash)/, /T3|OpenClaw|OpenMaus|Artifacts/]) {
    assert.doesNotMatch(FLAG_JS, pattern, `注入脚本命中禁用模式 ${pattern}`);
  }
});

test("真设置页 + 真网关 RPC + 真 MetreLock：锁定拒绝 → 解锁 → 开启落盘 → 一键回退落盘并跳转", async () => {
  const dir = tmpDir();
  try {
    const lock = makeMetreLock({
      hashRecord: {
        configured: true, algorithm: "scrypt", N: 16384, r: 8, p: 1, keylen: 32,
        salt: "a".repeat(32), hash: "b".repeat(64),
      },
      verifyPassword: async (password) => password === "integration-password",
    });
    assert.equal(lock.isLocked(), true);
    const api = makeGatewayApi();
    const {store} = registerMetreWebFlag(api, {root: dir, isLocked: () => lock.isLocked()});
    const flagFile = path.join(dir, METRE_WEB_FLAG_FILENAME);

    const env = fakeDom({mode: "metre", pathname: "/metre/"});
    const host = makeSettingsHost(env);
    env.win.__laolaoSidebar = {
      gwRequest: (method, params) => invokeGateway(api.methods.get(method), params).then((result) => {
        if (result.ok) return result.payload;
        throw new Error(result.error?.message || "操作失败");
      }),
    };
    vm.runInNewContext(FLAG_JS, {window: env.win, document: env.doc, console});
    env.win.dispatch("pinkie:settings-engines", {detail: {host}});
    await flush();
    const button = (text) => host.find((node) => node.tagName === "BUTTON" && node.textContent === text);
    const status = host.find((node) => node.dataset.pkMetreWebStatus === "1");
    assert.equal(status.textContent, "当前为旧版界面（默认关闭）");

    button(ENABLE_TEXT).click();       // 真锁拒绝，状态不变、不跳
    await flush();
    assert.match(status.textContent, new RegExp(LOCKED_ERROR.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    assert.equal(store.isEnabled(), false);
    assert.deepEqual(env.navigations, []);

    assert.equal((await lock.unlock("integration-password")).ok, true);
    assert.equal(lock.isLocked(), false);
    button(ENABLE_TEXT).click();       // 解锁后开启，落盘、跳转
    await flush();
    assert.equal(store.isEnabled(), true);
    assert.deepEqual(JSON.parse(fs.readFileSync(flagFile, "utf8")).enabled, true);
    assert.deepEqual(env.navigations, ["/metre/"]);
    assert.equal(status.textContent, "新版 Metre 已开启（实验性）");

    env.win.location.pathname = "/metre/index.html";
    button(ROLLBACK_TEXT).click();     // 一键回退，落盘、立即回 /
    await flush();
    assert.equal(store.isEnabled(), false);
    assert.deepEqual(JSON.parse(fs.readFileSync(flagFile, "utf8")).enabled, false);
    assert.deepEqual(env.navigations, ["/metre/", "/"]);
    assert.equal(status.textContent, "已回退到原版 Metre 界面");
    assert.deepEqual(listTmpFiles(dir), []);
  } finally {
    cleanup(dir);
  }
});

// ---------------------------------------------------------------------------
// 打包与清单一致性
// ---------------------------------------------------------------------------

test("head 片段、regions.json、打包清单与内核文件清单都已登记，孤岛文件已删除", () => {
  const head = fs.readFileSync(path.join(REPO_ROOT, "ui/injections/laolao-head.fragment.html"), "utf8");
  const settingsUserTag = '<script defer src="/laolao-settings-user.js?v=@hash"></script>';
  const settingsUserAt = head.indexOf(settingsUserTag);
  const flagTag = '<script defer src="/laolao-metre-web-flag.js?v=@hash"></script>';
  assert.ok(settingsUserAt >= 0);
  assert.ok(head.includes(flagTag));
  assert.equal(head.indexOf(flagTag), settingsUserAt + settingsUserTag.length);

  const regions = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "ui/injections/regions.json"), "utf8"));
  const metre = regions.regions.find((region) => region.id === "metre");
  assert.ok(metre?.files.includes("laolao-metre-web-flag.js"));
  assert.equal(fs.existsSync(path.join(REPO_ROOT, "services/mode-architecture/metre-web-flag-ui.mjs")), false);

  for (const file of ["services/mode-architecture/setup.py", "installer/macos/apply-theme.sh"]) {
    assert.match(fs.readFileSync(path.join(REPO_ROOT, file), "utf8"), /metre-web-flag\.mjs/);
  }
  const pythonCmd = (process.platform === "win32" ? ["python", "python3"] : ["python3", "python"]).find((cmd) => {
    try { execFileSync(cmd, ["--version"], {stdio: "pipe"}); return true; } catch { return false; }
  }) || "python3";
  const bundleOut = execFileSync(pythonCmd, ["-c", [
    "import sys; sys.path.insert(0, 'tools/ui-parity'); import bundle;",
    "files = bundle.source_files('.');",
    "assert 'laolao-metre-web-flag.js' in files;",
    "print(files['laolao-metre-web-flag.js'].as_posix())",
  ].join("\n")], {cwd: REPO_ROOT, encoding: "utf8"});
  assert.match(bundleOut, /ui[\/\\]injections[\/\\]laolao-metre-web-flag\.js/);
  assert.equal(fs.existsSync(path.join(REPO_ROOT, "tools/health/exceptions.d/mac-k8-3-pr5-flag-prep.json")), false);
});

// ---------------------------------------------------------------------------
// 真实网关 RPC 协议 + MetreLock 集成
// ---------------------------------------------------------------------------

function makeGatewayApi() {
  const methods = new Map();
  const registrations = [];
  return {
    methods,
    registrations,
    registerGatewayMethod(name, handler, options) {
      methods.set(name, handler);
      registrations.push({ name, handler, options });
    },
  };
}

function invokeGateway(method, params = {}) {
  return new Promise((resolve) => {
    method({
      params,
      respond(ok, payload, error) {
        resolve({ ok, payload, error });
      },
    });
  });
}

function makeMetreLock(options = {}) {
  const dir = tmpDir();
  const lock = new MetreLock({
    mode: { channel: "release", source: "integration-test" },
    pinkieStateRoot: dir,
    stateFile: path.join(dir, "guard", "metre-lock.json"),
    hashFile: path.join(dir, "metre-lock-hash.json"),
    machineId: "metre-web-flag-integration",
    ...options,
  });
  return lock;
}

test("registerMetreWebFlag 以真实网关协议注册两个 RPC 及各自 scope", () => {
  const api = makeGatewayApi();
  const dir = tmpDir();
  try {
    const { store } = registerMetreWebFlag(api, { root: dir });
    assert.equal(store.isEnabled(), false);
    assert.deepEqual(
      api.registrations.map(({ name, options }) => ({ name, scope: options?.scope })),
      [
        { name: RPC_STATUS, scope: "operator.read" },
        { name: RPC_SET, scope: "operator.admin" },
      ],
    );
    for (const { handler } of api.registrations) {
      assert.equal(typeof handler, "function");
      assert.equal(handler({ respond() {} }) instanceof Promise, true);
    }
  } finally {
    cleanup(dir);
  }
});

test("网关 status 默认 OFF、set 原子持久化 ON/OFF，非法 enabled 走 INVALID_REQUEST", async () => {
  const api = makeGatewayApi();
  const dir = tmpDir();
  try {
    registerMetreWebFlag(api, { root: dir, now: () => 4242 });
    const flagFile = path.join(dir, METRE_WEB_FLAG_FILENAME);

    const initial = await invokeGateway(api.methods.get(RPC_STATUS));
    assert.deepEqual(initial, {
      ok: true,
      payload: {
        ok: true,
        enabled: false,
        defaultEnabled: false,
        entryPath: "/",
        legacyPath: "/",
        rollbackAvailable: true,
        updatedAt: 0,
      },
      error: undefined,
    });
    assert.equal(fs.existsSync(flagFile), false);

    const on = await invokeGateway(api.methods.get(RPC_SET), { enabled: true });
    assert.equal(on.ok, true);
    assert.equal(on.payload.enabled, true);
    assert.equal(on.payload.entryPath, "/metre/");
    assert.equal(on.payload.updatedAt, 4242);
    assert.deepEqual(JSON.parse(fs.readFileSync(flagFile, "utf8")), { enabled: true, updatedAt: 4242 });

    const reloaded = new MetreWebFlagStore({ file: flagFile });
    assert.equal(reloaded.isEnabled(), true);
    assert.equal(reloaded.status().entryPath, "/metre/");

    const off = await invokeGateway(api.methods.get(RPC_SET), { enabled: false });
    assert.equal(off.ok, true);
    assert.equal(off.payload.enabled, false);
    assert.equal(off.payload.entryPath, "/");
    assert.deepEqual(JSON.parse(fs.readFileSync(flagFile, "utf8")), { enabled: false, updatedAt: 4242 });
    assert.deepEqual(listTmpFiles(dir), []);

    for (const bad of [undefined, {}, { enabled: "true" }, { enabled: 1 }, { enabled: null }]) {
      const result = await invokeGateway(api.methods.get(RPC_SET), bad);
      assert.equal(result.ok, false);
      assert.equal(result.payload, undefined);
      assert.deepEqual(result.error, {
        code: "INVALID_REQUEST",
        message: "参数 enabled 必须为布尔值",
      });
    }
    assert.equal(new MetreWebFlagStore({ file: flagFile }).isEnabled(), false);
  } finally {
    cleanup(dir);
  }
});

test("锁定态：MetreLock 拦截 set，registerMetreWebFlag 也以 LOCKED_ERROR 拒绝 set 且 status 可读", async () => {
  const dir = tmpDir();
  try {
    const lock = makeMetreLock();
    assert.equal(lock.isLocked(), true);
    assert.equal(lock.checkGatewayRequest(RPC_SET, { enabled: true }), LOCKED_ERROR);
    assert.equal(lock.checkGatewayRequest(RPC_STATUS, {}), "");

    const api = makeGatewayApi();
    registerMetreWebFlag(api, { root: dir, isLocked: () => lock.isLocked() });

    const status = await invokeGateway(api.methods.get(RPC_STATUS));
    assert.equal(status.ok, true);
    assert.equal(status.payload.enabled, false);

    const denied = await invokeGateway(api.methods.get(RPC_SET), { enabled: true });
    assert.equal(denied.ok, false);
    assert.equal(denied.payload, undefined);
    assert.deepEqual(denied.error, { code: "INVALID_REQUEST", message: LOCKED_ERROR });
    assert.equal(new MetreWebFlagStore({ file: path.join(dir, METRE_WEB_FLAG_FILENAME) }).isEnabled(), false);
  } finally {
    cleanup(dir);
  }
});

test("解锁态与 dev 通道放行 set，rollback / set(false) 立即回退到 OFF", async () => {
  const dir = tmpDir();
  try {
    const lock = makeMetreLock({
      hashRecord: {
        configured: true,
        algorithm: "scrypt",
        N: 16384,
        r: 8,
        p: 1,
        keylen: 32,
        salt: "a".repeat(32),
        hash: "b".repeat(64),
      },
      verifyPassword: async (password) => password === "integration-password",
    });
    assert.equal((await lock.unlock("integration-password")).ok, true);
    assert.equal(lock.isLocked(), false);
    assert.equal(lock.checkGatewayRequest(RPC_SET, { enabled: true }), "");

    const api = makeGatewayApi();
    const { store } = registerMetreWebFlag(api, { root: dir, isLocked: () => lock.isLocked() });
    const enabled = await invokeGateway(api.methods.get(RPC_SET), { enabled: true });
    assert.equal(enabled.ok, true);
    assert.equal(enabled.payload.enabled, true);

    const rolledBack = store.rollback();
    assert.equal(rolledBack.enabled, false);
    assert.equal(store.isEnabled(), false);
    const off = await invokeGateway(api.methods.get(RPC_SET), { enabled: false });
    assert.equal(off.ok, true);
    assert.equal(off.payload.enabled, false);
    assert.equal(new MetreWebFlagStore({ file: path.join(dir, METRE_WEB_FLAG_FILENAME) }).isEnabled(), false);

    const devLock = makeMetreLock({ mode: { channel: "dev", source: "integration-test" } });
    assert.equal(devLock.isLocked(), false);
    assert.equal(devLock.checkGatewayRequest(RPC_SET, { enabled: true }), "");
    const devApi = makeGatewayApi();
    registerMetreWebFlag(devApi, { root: dir, isLocked: () => devLock.isLocked() });
    const devSet = await invokeGateway(devApi.methods.get(RPC_SET), { enabled: true });
    assert.equal(devSet.ok, true);
    assert.equal(devSet.payload.enabled, true);
  } finally {
    cleanup(dir);
  }
});

test("index.mjs 源码导入并接线 registerMetreWebFlag，且不超过 1500 行", () => {
  const source = fs.readFileSync(path.join(REPO_ROOT, "services/mode-architecture/index.mjs"), "utf8");
  const lines = source.split("\n");
  const lineCount = lines.length > 0 && lines.at(-1) === "" ? lines.length - 1 : lines.length;
  assert.ok(lineCount <= 1500, `index.mjs 有 ${lineCount} 行，超过 1500 行上限`);
  assert.match(source, /import\s*\{\s*registerMetreWebFlag\s*\}\s*from\s*['"]\.\/metre-web-flag\.mjs['"]/);
  assert.match(
    source,
    /registerMetreWebFlag\(toolApi,\s*\{\s*root:\s*pinkieStateRoot\(\),\s*isLocked:\s*\(\)\s*=>\s*metreLock\.isLocked\(\)\s*\}\)/,
  );
});
