// P4（#96 L62）：Metre 审批卡、「允许的命令」卡和解锁框不再把英文原文 / 堆栈 / undefined / [object Object] 写进界面。
// 复发场景：网关超时或断线时 gwRequest 抛 Error('gateway timeout') / Error('gateway socket unavailable')，
// 网关回 ok:false 时带英文 message，或者 reject 的根本不是 Error（undefined、普通对象）。
// 修复前：审批行显示「没批成：gateway timeout」，toast 显示「没改成：[object Object]」，允许清单状态行
// 显示「读不到审批设置：gateway socket unavailable」「没存上：undefined」，解锁框错误行显示「gateway timeout」。
// 修复后：界面上只放中文说明，固定分类进 console.warn（不记录原文）；本来就是中文的提示照原样显示。
// 权限卡从实际编译内核挂载；解锁框由真实构建的 Control UI 原生 boot 挂载，拦截所有外网。
import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {bootMetrePermFixture,permFixtureOrigin} from './helpers/native-perm-fixture.mjs';
import {fileURLToPath} from 'node:url';
import {bootControlUi} from './helpers/control-ui-native.mjs';
import {launchRealBrowser} from './visual/lib/real-harness.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (name) => fs.readFileSync(path.join(root, 'ui/injections', name), 'utf8');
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
// Native permission owner running on the same isolated shell used by the
// original test. Synthetic request errors enter through its fake gateway;
// do not copy safeError or approval implementation into the test.
let nativeBrowserPromise;
const nativeBrowser=()=>nativeBrowserPromise??=launchRealBrowser(process.env.PINKIE_IMAGE_UI_ENGINE||'chromium');
after(async()=>{if(nativeBrowserPromise)await (await nativeBrowserPromise).close();});
async function permEnv(t, failure) {
  const browser=await nativeBrowser();
  const context=await browser.newContext({viewport:{width:820,height:760}});t.after(()=>context.close());
  const p=await context.newPage();

  await permFixtureOrigin(p,`<!doctype html><html data-laolao-mode="metre"><body><div class="chat-main"><openclaw-chat-pane></openclaw-chat-pane><div class="agent-chat__composer-controls"><button class="pk-eng-chip">Metre</button></div></div><openclaw-exec-approval><div class="exec-approval-card"><div class="exec-approval-title"></div><div class="exec-approval-actions"></div></div></openclaw-exec-approval></body></html>`);
  const input=failure instanceof Error?{message:failure.message,stack:failure.stack}:failure;
  await p.evaluate(input=>{
    const fail=()=>{if(input&&'message' in input)throw Object.assign(new Error(input.message),{stack:input.stack});throw input;};
    document.querySelector('openclaw-chat-pane').state={sessionKey:'agent:metre:dashboard:t1'};
    window.__planOn=false;window.__toasts=[];
    window.__laolaoSidebar={gwRequest:async (m)=>{
      if(m==='exec.approvals.get')return {hash:'h1',file:{agents:{}}};
      if(m==='pinkie.metre.planMode.get')return {on:window.__planOn};
      if(m==='pinkie.plan.get')return {plan:{items:[{status:'pending',text:'a'}]}};
      if(m==='pinkie.metre.planMode.set'||m==='chat.send'||/approval.resolve$/.test(m))return fail();
      return {};
    },toast:m=>window.__toasts.push(m)};
    const mk=(id,kind='exec')=>({id,kind,createdAtMs:Date.now(),expiresAtMs:Date.now()+120000,request:{sessionKey:'agent:metre:dashboard:t1',command:'npm test',allowedDecisions:['allow-once','deny']}});
    const kind=input?.message==='这条审批已经过期'?'plugin':'exec';
    document.querySelector('openclaw-exec-approval').props={queue:[mk('a1'),mk('a2',kind)],onDecideFor:(id,decision)=>window.__laolaoSidebar.gwRequest(kind+'.approval.resolve',{id,decision})};
  },input);
  await bootMetrePermFixture(p);
  await p.evaluate(async()=>{
    await window.PinkieMetrePerm.refresh();
    const old=console.warn.bind(console); window.__permWarnings=[];
    console.warn=(...args)=>{window.__permWarnings.push(args);old(...args);};
  });
  return {p};
}
async function approveError(p,decision='allow-once') {
  await p.evaluate(()=>window.PinkieMetrePerm.paintApproval());
  const row=p.locator('.pk-perm-q__row').first();
  await row.getByRole('button',{name:decision==='deny'?'拒绝':'允许一次',exact:true}).click();
  await p.waitForFunction(()=>!!document.querySelector('.pk-perm-q__row')?.dataset.error);
  return row.getAttribute('data-error');
}
for (const [name,failure] of FAILURES) {
  test(`审批卡：网关失败（${name}）时「没批成」只显示中文，安全分类进日志`,async t=>{
    const {p}=await permEnv(t,failure);
    const error=await approveError(p);
    assert.match(error,/^没批成：[㐀-鿿]/);assert.doesNotMatch(error,LEAK);
    assert.deepEqual(await p.evaluate(()=>window.__permWarnings),[['[pinkie-metre-perm] approval decision failed']],'必须有且只有一条固定分类 warning，不携带原始错误/命令/ID/堆栈');
    assert.deepEqual(await p.locator('.pk-perm-q__row button').evaluateAll(buttons=>buttons.map(b=>b.disabled)),[false,false],'失败后恢复按钮而不是锁死');
  });
  test(`先出方案 / 照方案做：网关失败（${name}）时 toast 只显示中文`,async t=>{
    const {p}=await permEnv(t,failure);
    const detail=async()=>{await p.locator('.pk-perm-chip--stat').click();await p.locator('.pk-perm-pop--more .pk-perm-pop__item').first().click();};
    await detail();await p.locator('.pk-perm-pop__acts button').nth(1).click();
    await p.waitForFunction(()=>window.__toasts.length===1);
    await p.keyboard.press('Escape');
    await p.evaluate(()=>{window.__planOn=true;return window.PinkieMetrePerm.refresh();});
    await detail();await p.locator('.pk-perm-pop__btn--go').click();
    await p.waitForFunction(()=>window.__toasts.length===2);
    const toasts=await p.evaluate(()=>window.__toasts);
    assert.equal(toasts.length,2);assert.match(toasts[0],/^没改成：[㐀-鿿]/);assert.match(toasts[1],/^没发出去：[㐀-鿿]/);
    for(const text of toasts)assert.doesNotMatch(text,LEAK);
  });
}
test('审批卡：服务端本来就是中文的提示照原样显示',async t=>{
  const {p}=await permEnv(t,new Error('这条审批已经过期'));
  assert.equal(await approveError(p,'deny'),'没批成：这条审批已经过期');
});

// 允许清单的读写错误由 metre-allow.test.mjs 在真实内核页面验证。
// ---------- 解锁框（lock） ----------
test('原生解锁框：所有网关失败只显示中文，不泄露英文原文', {timeout: 180000}, async t => {
  const browser=await nativeBrowser();
  const context=await browser.newContext({viewport:{width:640,height:420}});t.after(()=>context.close());
  const page=await context.newPage();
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
