// P4（#96 L62）：Metre 审批卡、「允许的命令」卡和解锁框不再把英文原文 / 堆栈 / undefined / [object Object] 写进界面。
// 复发场景：网关超时或断线时 gwRequest 抛 Error('gateway timeout') / Error('gateway socket unavailable')，
// 网关回 ok:false 时带英文 message，或者 reject 的根本不是 Error（undefined、普通对象）。
// 修复前：审批行显示「没批成：gateway timeout」，toast 显示「没改成：[object Object]」，允许清单状态行
// 显示「读不到审批设置：gateway socket unavailable」「没存上：undefined」，解锁框错误行显示「gateway timeout」。
// 修复后：界面上只放中文说明，原文进 console.warn；本来就是中文的提示照原样显示。
// 权限卡仍从实际注入提取；解锁框由真实构建的 Control UI 原生 boot 挂载，拦截所有外网。
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {fileURLToPath} from 'node:url';
import {bootControlUi} from './helpers/control-ui-native.mjs';
import {launchRealBrowser} from './visual/lib/real-harness.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (name) => fs.readFileSync(path.join(root, 'ui/injections', name), 'utf8');
const PERM = read('laolao-metre-perm.js');
const line = (src, prefix) => {
  const start = src.indexOf(prefix);
  assert.ok(start >= 0, `找不到 ${prefix}`);
  return src.slice(start, src.indexOf('\n', start));
};
const between = (src, from, to) => {
  const start = src.indexOf(from), end = src.indexOf(to, start);
  assert.ok(start >= 0 && end > start, `找不到 ${from} … ${to}`);
  return src.slice(start, end);
};
// 修复前文件里没有 zh：给一个「原样返回」的替身，好让代码段照旧能跑、断言在「原文漏出」上失败。
const zhOf = (src) => (src.includes('const zh = ') ? line(src, 'const zh = ') : 'const zh = (e, f) => String(e?.message ?? e);');
const flush = async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setImmediate(r)); };
const LEAK = /gateway|timeout|socket|unavailable|ECONN|Traceback|undefined|\[object|[{}]|\bat\s/i;
const consoleSpy = () => { const warnings = []; return {warnings, console: {warn: (...a) => warnings.push(a.map((x) => String(x?.message ?? x)).join(' '))}}; };
// 网关失败的几种样子：英文 Error、带堆栈的 Error、普通对象、undefined
const stack = Object.assign(new Error('Cannot read properties of undefined'), {stack: 'TypeError: x\n    at gwRequest (laolao-sidebar.js:146:20)'});
const FAILURES = [
  ['gateway timeout', new Error('gateway timeout')],
  ['gateway socket unavailable', new Error('gateway socket unavailable')],
  ['英文 message', new Error('exec approval not found')],
  ['普通对象', {code: 'UNAVAILABLE'}],
  ['undefined', undefined],
  ['带堆栈', stack],
];

// ---------- 审批卡（perm） ----------
function permEnv(rpc) {
  const spy = consoleSpy(), toasts = [];
  const code = `(() => {
    ${line(PERM, 'const el = ')}
    ${line(PERM, 'const clip = ')}
    ${zhOf(PERM)}
    const METRE = /^agent:metre:/, uid = () => 'u1', paint = () => {};
    const state = {key: 'agent:metre:dashboard:t1', planOn: false};
    ${between(PERM, 'async function decide(', '  // 原生 openclaw-modal-dialog')}
    ${between(PERM, 'async function togglePlan(', '  function chip(')}
    return {decide, togglePlan, approvePlan};
  })()`;
  const document = {createElement: (t) => ({tagName: t, className: '', textContent: ''})};
  const window = {__laolaoSidebar: {toast: (m) => toasts.push(m)}};
  const fns = vm.runInNewContext(code, {document, window, rpc, console: spy.console, globalThis: {console: spy.console}});
  return {...fns, toasts, warnings: spy.warnings};
}
const fakeRow = () => {
  const acts = {replaceChildren() {}};
  return {dataset: {}, querySelectorAll: () => [], querySelector: () => acts};
};

for (const [name, failure] of FAILURES) {
  test(`审批卡：网关失败（${name}）时「没批成」只显示中文，原文进日志`, async () => {
    const e = permEnv(async () => { throw failure; });
    const row = fakeRow();
    await e.decide({id: 'a2', kind: 'exec'}, 'allow-once', row);
    assert.match(row.dataset.error, /^没批成：[㐀-鿿]/);
    assert.doesNotMatch(row.dataset.error, LEAK);
    if (failure) assert.ok(e.warnings.length >= 1, '原文应进 console.warn');
  });
  test(`先出方案 / 照方案做：网关失败（${name}）时 toast 只显示中文`, async () => {
    const e = permEnv(async () => { throw failure; });
    await e.togglePlan();
    await e.approvePlan();
    assert.equal(e.toasts.length, 2);
    assert.match(e.toasts[0], /^没改成：[㐀-鿿]/);
    assert.match(e.toasts[1], /^没发出去：[㐀-鿿]/);
    for (const t of e.toasts) assert.doesNotMatch(t, LEAK);
  });
}
test('审批卡：服务端本来就是中文的提示照原样显示', async () => {
  const e = permEnv(async () => { throw new Error('这条审批已经过期'); });
  const row = fakeRow();
  await e.decide({id: 'a2', kind: 'plugin'}, 'deny', row);
  assert.equal(row.dataset.error, '没批成：这条审批已经过期');
});

// 允许清单的读写错误由 metre-allow.test.mjs 在真实内核页面验证。
// ---------- 解锁框（lock） ----------
test('原生解锁框：所有网关失败只显示中文，不泄露英文原文', {timeout: 180000}, async t => {
  const browser = await launchRealBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({viewport: {width: 640, height: 420}});
  const url = 'http://metre-lock-fixture.invalid/';
  await page.route('**/*', route => route.request().isNavigationRequest() && route.request().url() === url
    ? route.fulfill({contentType: 'text/html', body: '<!doctype html>'})
    : route.abort());
  const pageErrors = [];
  page.on('pageerror', err => pageErrors.push(err.message));
  for (const name of ['codicon.css', 'codicon.ttf']) {
    await page.route(url + 'laolao-vendor-codicons/' + name + '*', route => route.fulfill({
      path: path.join(root, 'ui/injections/laolao-vendor-codicons', name),
    }));
  }
  await page.goto(url);
  await page.setContent('<html data-laolao-mode="chat" data-theme-mode="light"><body></body></html>');
  await page.evaluate(() => {
    window.localStorage.setItem('laolao:active-mode', 'chat');
    window.__lockFixture = {statusFails: false, scenario: 0, calls: [], toasts: []};
    window.__laolaoToast = value => window.__lockFixture.toasts.push(value);
    window.__laolaoSidebar = {gwRequest: async (method, params) => {
      const fixture = window.__lockFixture;
      if (method === 'pinkie.guard.metreStatus') {
        if (fixture.statusFails) throw new Error('gateway socket unavailable');
        return {required: true, locked: true, unlocked: false, configured: true, remainingAttempts: 5};
      }
      if (method !== 'pinkie.guard.metreUnlock') return {};
      fixture.calls.push(params);
      switch (fixture.scenario) {
        case 0: throw new Error('gateway timeout');
        case 1: throw new Error('gateway socket unavailable');
        case 2: throw new Error('exec approval not found');
        case 3: throw {code: 'UNAVAILABLE'};
        case 4: throw undefined;
        case 5: throw Object.assign(new Error('Cannot read properties of undefined'), {stack: 'TypeError: x\n    at gwRequest (laolao-sidebar.js:146:20)'});
        case 6: return {ok: false, code: 'WRONG_PASSWORD', error: '开发者密码不正确。', remainingAttempts: 4};
      }
    }};
  });
  await bootControlUi(page, () => !!window.__pinkieMetreLock?.ensureUnlocked);
  await page.evaluate(() => { void window.__pinkieMetreLock.ensureUnlocked(); });
  const input = page.locator('.laolao-metre-lock-dialog__input');
  const submit = page.locator('.laolao-metre-lock-dialog__btn--primary');
  const error = page.locator('.laolao-metre-lock-dialog__error');
  await input.waitFor();
  for (let i = 0; i <= FAILURES.length; i++) {
    await t.test(i < FAILURES.length ? FAILURES[i][0] : '服务端返回中文错误照原样显示', async () => {
      await page.evaluate(index => { window.__lockFixture.scenario = index; }, i);
      await input.fill('pw');
      await submit.click();
      await page.waitForFunction(count => window.__lockFixture.calls.length === count &&
        document.querySelector('.laolao-metre-lock-dialog__btn--primary')?.textContent === '解锁', i + 1);
      assert.deepEqual(await page.evaluate(() => window.__lockFixture.calls.at(-1)), {password: 'pw'});
      const actual = await error.textContent();
      if (i < FAILURES.length) assert.match(actual, /^[㐀-鿿]/);
      else assert.match(actual, /^开发者密码不正确。/);
      assert.doesNotMatch(actual, LEAK);
    });
  }
  await t.test('解锁框打不开时的 toast 不显示英文错误原文', async () => {
    await input.press('Escape');
    await input.waitFor({state: 'detached'});
    const result = await page.evaluate(async () => {
      window.__lockFixture.statusFails = true;
      const ok = await window.__pinkieMetreLock.ensureUnlocked();
      return {ok, toast: window.__lockFixture.toasts.at(-1)};
    });
    assert.equal(result.ok, false);
    assert.match(result.toast, /^[㐀-鿿]/);
    assert.doesNotMatch(result.toast, LEAK);
  });
  assert.deepEqual(pageErrors, []);
});
