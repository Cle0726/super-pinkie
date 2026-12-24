import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {metrePage} from "./helpers/metre-page.mjs";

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
// Load the same control UI entry as the application, with an isolated settings host.
const SETTINGS_JS = fs.readFileSync(path.join(REPO_ROOT, "ui/injections/laolao-settings-user.js"), "utf8");
const OFF = "当前为旧版界面（默认关闭）";
const ON = "新版 Metre 已开启（实验性）";
const UNKNOWN = "无法读取开关状态，当前状态未确认";

async function settingsPage(t) {
  const page = await metrePage(t, () => !!window.Pinkie?.metreWebFlag, () => {
    window.mountSettings = () => {
      const host = document.createElement("section");
      host.className = "pinkie-user-settings__engines";
      host.pinkieKit = {row(parent, title, description) {
        const control = document.createElement("div");
        control.className = "pinkie-user-settings__row-control";
        parent.append(title, description, control);
        return {control};
      }};
      document.body.append(host);
      window.host = host;
      return host;
    };
    window.dispatchSettings = () => window.dispatchEvent(new CustomEvent("pinkie:settings-engines", {detail: {host: window.host}}));
    window.mountSettings();
    window.readCount = 0;
    window.__laolaoSidebar = {gwRequest: async method => {
      if (method === "pinkie.metreWeb.status") window.readCount++;
      return {enabled: false};
    }};
  });
  page.setDefaultTimeout(4000);
  return page;
}

test("连接卡片在内核前后挂载都只读一次，保留按钮语义和无障碍提示", async t => {
  const page = await settingsPage(t);
  for (const order of ["before", "after"]) {
    const result = await page.evaluate(order => {
      if (order === "after") {
        window.host.remove();
        window.mountSettings();
      }
      window.dispatchSettings();
      window.dispatchSettings();
      const controls = window.host.querySelectorAll("[data-pk-metre-web-controls]");
      const status = window.host.querySelector("[data-pk-metre-web-status]");
      return {count: controls.length, parent: controls[0].parentNode.className, cls: controls[0].className,
        text: window.host.textContent, reads: window.readCount,
        status: [status.tagName, status.className, status.role || status.getAttribute("role"), status.getAttribute("aria-live")],
        buttons: [...controls[0].querySelectorAll("button")].map(b => [b.type, b.className, b.textContent, b.dataset.pkMetreWebAction, b.getAttribute("aria-label")])};
    }, order);
    assert.equal(result.count, 1);
    assert.equal(result.reads, order === "before" ? 1 : 2);
    assert.equal(result.parent, "pinkie-user-settings__row-control");
    assert.equal(result.cls, "pinkie-user-settings__segments");
    assert.ok(result.text.includes("新版 Metre（实验性）"));
    assert.ok(result.text.includes("默认关闭。开启后进入新版独立前台（/metre/）；随时可一键关闭并立即回退到原版界面，五个老模式不受影响。"));
    assert.deepEqual(result.status, ["P", "pinkie-user-settings__soft-note", "status", "polite"]);
    assert.deepEqual(result.buttons, [
      ["button", "pinkie-user-settings__choice", "开启新版", "enable", "开启新版 Metre（实验性）"],
      ["button", "pinkie-user-settings__choice", "关闭（回退旧版）", "rollback", "关闭新版 Metre 并回退旧版"],
    ]);
  }
  assert.equal(await page.evaluate(() => {
    const bad = document.createElement("section");
    window.Pinkie.metreWebFlag.mount(null);
    window.Pinkie.metreWebFlag.mount(bad);
    return !bad.dataset.pkMetreWebFlag && !bad.children.length;
  }), true);
});

test("读取与写入异常均保留可信按下态，写入失败提示不被迟到的读取覆盖", async t => {
  const page = await settingsPage(t);
  for (const scenario of ["offline", "throw", "null", "invalid", "rejected", "wrong", "early", "late"]) {
    const result = await page.evaluate(async scenario => {
      window.host.remove();
      const host = window.mountSettings();
      let finish;
      const initial = new Promise(resolve => { finish = resolve; });
      const writing = ["wrong", "early", "late"].includes(scenario);
      window.__laolaoSidebar = scenario === "offline" ? undefined : {gwRequest: async method => {
        if (method === "pinkie.metreWeb.set") {
          if (scenario === "wrong") return {enabled:true};
          throw new Error("不能回退");
        }
        if (method !== "pinkie.metreWeb.status") return {};
        if (scenario === "throw") throw new Error("offline");
        if (scenario === "late") return initial;
        if (writing) return {enabled:true};
        return {invalid: {enabled:1}, null: null, rejected:{ok:false, enabled:true}}[scenario];
      }};
      window.Pinkie.metreWebFlag.mount(host);
      await Promise.resolve();
      if (writing) {
        host.querySelector('[data-pk-metre-web-action=rollback]').click();
        await Promise.resolve();
        finish({enabled:true});
        await new Promise(resolve => setTimeout(resolve, 0));
      }
      return [host.querySelector("[role=status]").textContent,
        ...[...host.querySelectorAll("[data-pk-metre-web-action]")].map(b => b.getAttribute("aria-pressed"))];
    }, scenario);
    if (scenario === "wrong") assert.deepEqual(result, ["操作失败，请稍后重试", "true", "false"]);
    else if (["early", "late"].includes(scenario)) assert.deepEqual(result, ["不能回退", "true", "false"]);
    else assert.deepEqual(result, [UNKNOWN, "false", "false"]);
  }
});

test("五个老模式开启成功不进入新版，旧版路径回退不重复导航", async t => {
  const page = await settingsPage(t);
  const requests = [];
  page.on("request", request => { if (request.isNavigationRequest()) requests.push(request.url()); });
  for (const mode of LEGACY_MODES) {
    const writes = await page.evaluate(async mode => {
      document.documentElement.dataset.laolaoMode = mode;
      const writes = [];
      window.__laolaoSidebar = {gwRequest: async (method, params) => {
        if (method === "pinkie.metreWeb.set") writes.push(params.enabled);
        return params;
      }};
      for (const action of ["enable","rollback"]) {
        window.host.querySelector('[data-pk-metre-web-action=' + action + ']').click();
        await Promise.resolve();
      }
      return writes;
    }, mode);
    assert.deepEqual(writes, [true, false]);
  }
  assert.deepEqual(requests, []);
});

test("真实设置页插槽源码含 engines / pinkieKit / 事件派发，内核挂载事件可用", () => {
  assert.match(SETTINGS_JS, /pinkie-user-settings__engines/);
  assert.match(SETTINGS_JS, /pinkieKit\s*=\s*\{\s*row\s*,\s*setPressed\s*\}/);
  assert.match(SETTINGS_JS, /new CustomEvent\("pinkie:settings-engines",\s*\{detail:\s*\{host: enginesHost\}\}\)/);
});

test("真设置页 + 真网关 RPC + 真 MetreLock：锁定拒绝 → 解锁 → 开启落盘 → 一键回退落盘并跳转", async t => {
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

    const page = await settingsPage(t);
    const navigations = [];
    await page.route("http://metre.test/**", async route => {
      if (!route.request().isNavigationRequest()) return route.fallback();
      navigations.push(new URL(route.request().url()).pathname);
      // Abort each actual navigation after recording it, keeping the fixture mounted.
      // Chromium can leave a fulfilled 204 navigation pending; requestfailed
      // waits for its cancellation before changing the history for the next case.
      await route.abort("aborted");
    });
    await page.exposeFunction("flagGateway", async (method, params) => {
      const result = await invokeGateway(api.methods.get(method), params);
      if (result.ok) return result.payload;
      return {ok:false, error: result.error?.message || "操作失败"};
    });
    await page.evaluate(() => {
      window.host.remove();
      window.mountSettings();
      window.__laolaoSidebar = {gwRequest: window.flagGateway};
      window.Pinkie.metreWebFlag.mount(window.host);
    });
    const waitStatus = value => page.waitForFunction(value => window.host.querySelector("[data-pk-metre-web-status]").textContent === value, value);
    const click = action => page.locator('[data-pk-metre-web-action=' + action + ']').evaluate(el => el.click());
    await waitStatus(OFF);
    await click("enable");
    await waitStatus(LOCKED_ERROR);
    assert.equal(store.isEnabled(), false);
    assert.deepEqual(navigations, []);
    assert.equal((await lock.unlock("integration-password")).ok, true);
    assert.equal(lock.isLocked(), false);
    for (const pathname of ["/metre/", "/metre/index.html"]) {
      await page.evaluate(() => history.replaceState({}, "", "/"));
      await Promise.all([page.waitForEvent("requestfailed", r => r.url() === "http://metre.test/metre/" && r.isNavigationRequest()), click("enable")]);
      await waitStatus(ON);
      assert.equal(store.isEnabled(), true);
      assert.equal(JSON.parse(fs.readFileSync(flagFile, "utf8")).enabled, true);
      await page.evaluate(path => history.replaceState({}, "", path), pathname);
      await Promise.all([page.waitForEvent("requestfailed", r => r.url() === "http://metre.test/" && r.isNavigationRequest()), click("rollback")]);
      await waitStatus("已回退到原版 Metre 界面");
      assert.equal(store.isEnabled(), false);
      assert.equal(JSON.parse(fs.readFileSync(flagFile, "utf8")).enabled, false);
    }
    assert.deepEqual(navigations, ["/metre/", "/", "/metre/", "/"]);
    assert.deepEqual(listTmpFiles(dir), []);
  } finally {
    cleanup(dir);
  }
});

// ---------------------------------------------------------------------------
// 打包与清单一致性
// ---------------------------------------------------------------------------

test("内核独立提供开关，产品保留服务端打包和设置入口", () => {
  const head = fs.readFileSync(path.join(REPO_ROOT, "ui/injections/laolao-head.fragment.html"), "utf8");
  const settingsUserTag = '<script defer src="/laolao-settings-user.js?v=@hash"></script>';
  const settingsUserAt = head.indexOf(settingsUserTag);
  const flagTag = '<script defer src="/laolao-metre-web-flag.js?v=@hash"></script>';
  assert.ok(settingsUserAt >= 0);
  assert.ok(!head.includes(flagTag));

  const regions = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "ui/injections/regions.json"), "utf8"));
  const metre = regions.regions.find((region) => region.id === "metre");
  assert.ok(metre && !metre.files.includes("laolao-metre-web-flag.js"));
  assert.equal(fs.existsSync(path.join(REPO_ROOT, "services/mode-architecture/metre-web-flag-ui.mjs")), false);

  for (const file of ["services/mode-architecture/setup.py", "installer/macos/apply-theme.sh"]) {
    assert.match(fs.readFileSync(path.join(REPO_ROOT, file), "utf8"), /metre-web-flag\.mjs/);
  }
  const pythonCmd = (process.platform === "win32" ? ["python", "python3"] : ["python3", "python"]).find((cmd) => {
    try { execFileSync(cmd, ["--version"], {stdio: "pipe"}); return true; } catch { return false; }
  }) || "python3";
  execFileSync(pythonCmd, ["-c", [
    "import sys; sys.path.insert(0, 'tools/ui-parity'); import bundle;",
    "assert 'laolao-metre-web-flag.js' not in bundle.source_files('.')",
  ].join("\n")], {cwd: REPO_ROOT});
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
