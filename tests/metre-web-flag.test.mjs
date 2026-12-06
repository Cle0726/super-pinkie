import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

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

import {
  ENABLE_TEXT,
  FLAG_DESC,
  FLAG_LABEL,
  ROLLBACK_TEXT,
  mountMetreWebFlagSetting,
} from "../services/mode-architecture/metre-web-flag-ui.mjs";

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
// 轻量假 DOM
// ---------------------------------------------------------------------------

function makeElement(doc, tag) {
  const listeners = new Map();
  const el = {
    tagName: String(tag).toUpperCase(),
    children: [],
    parentNode: null,
    attrs: Object.create(null),
    dataset: Object.create(null),
    className: "",
    textContent: "",
    type: "",
    disabled: false,
    appendChild(child) {
      if (child.parentNode) child.parentNode.removeChild(child);
      child.parentNode = el;
      el.children.push(child);
      return child;
    },
    removeChild(child) {
      const idx = el.children.indexOf(child);
      if (idx >= 0) el.children.splice(idx, 1);
      child.parentNode = null;
      return child;
    },
    remove() {
      if (el.parentNode) el.parentNode.removeChild(el);
    },
    setAttribute(name, value) {
      el.attrs[name] = String(value);
    },
    getAttribute(name) {
      return name in el.attrs ? el.attrs[name] : null;
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    dispatch(type) {
      for (const fn of listeners.get(type) || []) fn({ type, target: el });
    },
    click() {
      if (!el.disabled) el.dispatch("click");
    },
    find(predicate) {
      for (const child of el.children) {
        if (predicate(child)) return child;
        const nested = child.find?.(predicate);
        if (nested) return nested;
      }
      return null;
    },
    findAll(predicate, out = []) {
      for (const child of el.children) {
        if (predicate(child)) out.push(child);
        child.findAll?.(predicate, out);
      }
      return out;
    },
  };
  void doc;
  return el;
}

function makeDoc() {
  const doc = {
    createElement(tag) {
      return makeElement(doc, tag);
    },
  };
  return doc;
}

function makeKit(doc) {
  return {
    row(host, label, desc) {
      const row = doc.createElement("div");
      row.className = "pk-row";
      const labelEl = doc.createElement("div");
      labelEl.textContent = label;
      const descEl = doc.createElement("div");
      descEl.textContent = desc;
      const control = doc.createElement("div");
      row.appendChild(labelEl);
      row.appendChild(descEl);
      row.appendChild(control);
      host.appendChild(row);
      return { row, control };
    },
    setPressed(el, pressed) {
      el.setAttribute("aria-pressed", pressed === true ? "true" : "false");
    },
  };
}

function makeHost(doc) {
  const host = makeElement(doc, "section");
  host.pinkieKit = makeKit(doc);
  return host;
}

function findButton(root, text) {
  return root.find((el) => el.tagName === "BUTTON" && el.textContent === text) || null;
}

function flush() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function mount(host, overrides = {}) {
  const doc = overrides.doc || makeDoc();
  const calls = { rpc: [], navigate: [] };
  const userRpc =
    overrides.rpc || (async (method, params) => ({ ok: true, enabled: params?.enabled === true }));
  const userNavigate = overrides.navigate || (() => {});
  const deps = {
    doc,
    win: {},
    getCurrentMode: () => "chat",
    getCurrentPath: () => "/",
    ...overrides,
    rpc: async (method, params) => {
      calls.rpc.push({ method, params });
      return userRpc(method, params);
    },
    navigate: (target) => {
      calls.navigate.push(target);
      userNavigate(target);
    },
  };
  const handle = mountMetreWebFlagSetting(host, deps);
  return { handle, calls, doc, host };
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
  assert.deepEqual([...LEGACY_MODES], ["chat", "project", "thinking", "learning", "unlimited"]);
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
// 设置页 UI 控制器
// ---------------------------------------------------------------------------

test("默认 OFF 渲染中文标题与说明，且不触发 navigate", async () => {
  const doc = makeDoc();
  const host = makeHost(doc);
  const { handle } = mount(host, {
    doc,
    rpc: async () => ({ ok: true, enabled: false }),
  });
  await flush();

  assert.ok(host.find((el) => el.textContent === FLAG_LABEL));
  assert.ok(host.find((el) => el.textContent === FLAG_DESC));
  assert.equal(handle.getState().enabled, false);
  assert.ok(findButton(host, ENABLE_TEXT));
  assert.ok(findButton(host, ROLLBACK_TEXT));
});

test("挂载时先 fail-closed 为 OFF，即使 RPC 稍后才返回开启", () => {
  const doc = makeDoc();
  const host = makeHost(doc);
  let resolveStatus;
  const pending = new Promise((resolve) => {
    resolveStatus = resolve;
  });
  const { handle } = mount(host, {
    doc,
    rpc: () => pending,
  });
  assert.equal(handle.getState().enabled, false);
  const statusEl = host.find((el) => el.getAttribute("role") === "status");
  assert.ok(statusEl);
  resolveStatus({ ok: true, enabled: true });
  return flush().then(() => {
    assert.equal(handle.getState().enabled, true);
  });
});

test("状态提示具备 role=status 与 aria-live=polite", async () => {
  const doc = makeDoc();
  const host = makeHost(doc);
  mount(host, { doc, rpc: async () => ({ ok: true, enabled: false }) });
  await flush();
  const statusEl = host.find((el) => el.getAttribute("role") === "status");
  assert.ok(statusEl);
  assert.equal(statusEl.getAttribute("aria-live"), "polite");
});

test("Metre 模式下点击开启会切换到 /metre/", async () => {
  const doc = makeDoc();
  const host = makeHost(doc);
  const { calls } = mount(host, {
    doc,
    getCurrentMode: () => "metre",
    rpc: async (method, params) => ({ ok: true, enabled: params?.enabled === true }),
  });
  await flush();
  findButton(host, ENABLE_TEXT).click();
  await flush();
  assert.deepEqual(
    calls.rpc.find((c) => c.method === RPC_SET),
    { method: RPC_SET, params: { enabled: true } },
  );
  assert.deepEqual(calls.navigate, ["/metre/"]);
});

test("非 Metre 老模式点击开启不会擅自跳离 /", async () => {
  for (const mode of LEGACY_MODES) {
    const doc = makeDoc();
    const host = makeHost(doc);
    const { calls } = mount(host, {
      doc,
      getCurrentMode: () => mode,
      getCurrentPath: () => "/",
      rpc: async (method, params) => ({ ok: true, enabled: params?.enabled === true }),
    });
    await flush();
    findButton(host, ENABLE_TEXT).click();
    await flush();
    assert.deepEqual(calls.navigate, [], `mode=${mode}`);
  }
});

test("一键关闭立即调用 set(false) 并从 /metre/ 回退 /", async () => {
  const doc = makeDoc();
  const host = makeHost(doc);
  const { calls, handle } = mount(host, {
    doc,
    getCurrentMode: () => "metre",
    getCurrentPath: () => "/metre/",
    rpc: async (method, params) => ({ ok: true, enabled: params?.enabled === true }),
  });
  await flush();
  assert.equal(handle.getState().enabled, false);
  findButton(host, ROLLBACK_TEXT).click();
  await flush();

  const setCalls = calls.rpc.filter((c) => c.method === RPC_SET);
  assert.deepEqual(setCalls.at(-1), { method: RPC_SET, params: { enabled: false } });
  assert.deepEqual(calls.navigate, ["/"]);
  assert.match(handle.getState().message, /已回退到原版 Metre 界面/);
});

test("已开启时点击关闭从 /metre/ 立即回退且无需二次确认", async () => {
  const doc = makeDoc();
  const host = makeHost(doc);
  const { calls, handle } = mount(host, {
    doc,
    getCurrentMode: () => "metre",
    getCurrentPath: () => "/metre/",
    rpc: async (method, params) => {
      if (method === RPC_STATUS) return { ok: true, enabled: true };
      return { ok: true, enabled: params?.enabled === true };
    },
  });
  await flush();
  assert.equal(handle.getState().enabled, true);
  findButton(host, ROLLBACK_TEXT).click();
  await flush();
  assert.equal(handle.getState().enabled, false);
  assert.deepEqual(calls.navigate, ["/"]);
});

test("在旧版界面点击关闭不会重复导航", async () => {
  const doc = makeDoc();
  const host = makeHost(doc);
  const { calls } = mount(host, {
    doc,
    getCurrentMode: () => "chat",
    getCurrentPath: () => "/",
    rpc: async (method, params) => ({ ok: true, enabled: params?.enabled === true }),
  });
  await flush();
  findButton(host, ROLLBACK_TEXT).click();
  await flush();
  assert.deepEqual(calls.navigate, []);
});

test("重复挂载幂等，返回同一句柄且不重复渲染", async () => {
  const doc = makeDoc();
  const host = makeHost(doc);
  const first = mount(host, { doc, rpc: async () => ({ ok: true, enabled: false }) });
  await flush();
  const childCount = host.children.length;
  const second = mount(host, { doc, rpc: async () => ({ ok: true, enabled: false }) });
  await flush();
  assert.equal(second.handle, first.handle);
  assert.equal(host.children.length, childCount);
  assert.equal(host.dataset.pkMetreWebFlag, "1");
});

test("RPC 抛异常时显示简洁中文错误且页面保持可用", async () => {
  const doc = makeDoc();
  const host = makeHost(doc);
  const { handle } = mount(host, {
    doc,
    rpc: async () => {
      throw new Error("boom");
    },
  });
  await flush();
  assert.match(handle.getState().message, /无法读取开关状态/);
  findButton(host, ENABLE_TEXT).click();
  await flush();
  assert.match(handle.getState().message, /操作失败/);
  assert.equal(handle.getState().destroyed, false);
  assert.ok(findButton(host, ENABLE_TEXT));
});

test("RPC 返回 ok:false 时使用中文错误提示", async () => {
  const doc = makeDoc();
  const host = makeHost(doc);
  const { handle } = mount(host, {
    doc,
    rpc: async () => ({ ok: false, error: "后端暂不可用" }),
  });
  await flush();
  findButton(host, ENABLE_TEXT).click();
  await flush();
  assert.equal(handle.getState().message, "后端暂不可用");
});

test("开启失败时保持 OFF 且不导航", async () => {
  const doc = makeDoc();
  const host = makeHost(doc);
  const { calls, handle } = mount(host, {
    doc,
    getCurrentMode: () => "metre",
    getCurrentPath: () => "/metre/",
    rpc: async (method, params) => {
      if (method === RPC_STATUS) return { ok: true, enabled: false };
      void params;
      return { ok: false, error: "参数 enabled 必须为布尔值" };
    },
  });
  await flush();
  findButton(host, ENABLE_TEXT).click();
  await flush();
  assert.equal(handle.getState().enabled, false);
  assert.deepEqual(calls.navigate, []);
});

test("destroy 后移除节点与标记，且不再响应点击", async () => {
  const doc = makeDoc();
  const host = makeHost(doc);
  const { calls, handle } = mount(host, {
    doc,
    rpc: async (method, params) => ({ ok: true, enabled: params?.enabled === true }),
  });
  await flush();
  handle.destroy();
  assert.equal(host.dataset.pkMetreWebFlag, undefined);
  assert.equal(host.__pkMetreWebFlagHandle, undefined);
  assert.equal(host.children.length, 0);
  handle.enable();
  handle.rollback();
  await flush();
  assert.deepEqual(calls.navigate, []);
});

test("纯中文文案，零第三方品牌词", () => {
  const forbidden = /T3|OpenClaw|OpenMaus|Artifacts/i;
  for (const text of [FLAG_LABEL, FLAG_DESC, ENABLE_TEXT, ROLLBACK_TEXT]) {
    assert.ok(text.length > 0);
    assert.doesNotMatch(text, forbidden);
  }
  assert.equal(FLAG_LABEL, "新版 Metre（实验性）");
  assert.equal(ENABLE_TEXT, "开启新版");
  assert.equal(ROLLBACK_TEXT, "关闭（回退旧版）");
});

// ---------------------------------------------------------------------------
// 默认 OFF 存量零变更回归断言
// ---------------------------------------------------------------------------

test("本 PR 未修改 ui/injections 与视觉基线（默认 OFF 存量零变更）", (t) => {
  const guarded = [
    "ui/injections/laolao-head.fragment.html",
    "ui/injections/laolao-settings-user.js",
    "tests/visual/real-baseline",
  ];
  let output;
  try {
    output = execFileSync("git", ["status", "--porcelain", "--", ...guarded], {
      cwd: REPO_ROOT,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
  } catch {
    t.skip("当前环境无法运行 git，跳过存量零变更检查");
    return;
  }
  assert.equal(output.trim(), "", `受保护文件出现改动:\n${output}`);
});

test("设置页模块加载零副作用（仅导入不产生全局变量）", () => {
  assert.equal(globalThis.__pkMetreWebFlagHandle, undefined);
  assert.equal(globalThis.pkMetreWebFlag, undefined);
  assert.ok(typeof mountMetreWebFlagSetting === "function");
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
