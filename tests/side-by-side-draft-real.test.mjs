import assert from 'node:assert/strict';
import test, {after, before} from 'node:test';
import {bootNativeSessionTools, aliasNativeSessionPanes} from './helpers/native-session-tools-fixture.mjs';
import {playwright} from '../tools/study-desk/harness.mjs';
import {KEY, openFixturePage, until} from './helpers/side-by-side-fixture.mjs';

const engine = process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium';
const action = 'pinkie.chat.sideBySide';
const draft = '  未受理的并排答\n请保留原文  ';
const tray = '.pinkie-tray__row[data-key="sidebyside"] .pinkie-tray__item';
let browser;
before(async () => { browser = await playwright()[engine].launch({headless: true}); });
after(async () => { await browser?.close(); });

async function open(t) {
  const {page, close} = await openFixturePage(browser);
  t.after(close);
  await page.locator('.pinkie-sbs-toggle').waitFor({state: 'attached'});
  await page.evaluate(() => {
    const pane = document.querySelector('#pane');
    pane.querySelector('textarea').addEventListener('input', e => pane.handleChatDraftChange(e.target.value));
  });
  return page;
}

for (const reason of ['unknown method', 'unsupported']) {
  test(`并排答：能力探测 ${reason} 后入口不可用，迟到的模型也不能再打开（${engine}）`, async t => {
    const page = await open(t);
    await page.evaluate(async ({KEY, action, reason}) => {
      const rpc = window.__laolaoSidebar.gwRequest, side = window.Pinkie.sideBySide;
      document.querySelector('[data-chat-model-option]').remove();
      let resume;
      window.__laolaoSidebar.gwRequest = async (method, params) => {
        if (method === action + '.status') return reason === 'unknown method'
          ? {ok: false, error: 'unknown method: ' + method}
          : {ok: true, phase: 'none', active: false, supported: false};
        if (method === 'sessions.list') await new Promise(resolve => { resume = resolve; });
        return rpc(method, params);
      };
      const pending = side.arm(KEY);
      await side.refresh(KEY);
      resume();
      await pending;
    }, {KEY, action, reason});
    await page.locator('.pinkie-tray-btn').click();
    // 内核用不了并排答时，工具箱里不留一条点不动的。
    assert.equal(await page.locator(tray).count(), 0);
    assert.equal(await page.locator('.pinkie-sbs-toggle').isDisabled(), true);
    assert.equal(await page.locator('.pinkie-sbs-models').count(), 0);
    assert.deepEqual(await page.evaluate(async ({KEY, action}) => {
      const side = window.Pinkie.sideBySide;
      await side.start({key: KEY, entryId: 'E-u1', models: ['p/a', 'p/b']});
      return [side.supported(), await side.arm(KEY), window.__test.calls.filter(c => c.method === action).length];
    }, {KEY, action}), [false, false, 0]);
  });
}

for (const reason of ['unknown method', 'unsupported', 'unsupported then unknown method']) {
  test(`并排答：运行中的状态探测区分方法缺失和禁止新开（${reason}，${engine}）`, async t => {
    const page = await open(t), input = page.locator('#pane textarea');
    await page.locator('.pinkie-tray-btn').click();
    await page.locator(tray).click();
    await page.keyboard.press('Escape');
    await until(page, () => document.querySelector('.pinkie-sbs-toggle')?.getAttribute('aria-pressed') === 'true');
    await input.fill('先发起比较');
    await input.press('Enter');
    await page.locator('.pinkie-sbs[data-phase="running"]').waitFor();
    const observed = await page.evaluate(async ({KEY, action, reason}) => {
      const side = window.Pinkie.sideBySide, api = window.__laolaoSidebar, rpc = api.gwRequest;
      const probeKey = 'agent:main:unsupported-probe';
      let activePolls = 0;
      api.gwRequest = async (method, params) => {
        if (method !== action + '.status') return rpc(method, params);
        if (params.key === probeKey) return {ok: true, active: false, phase: 'none', supported: false};
        if (++activePolls === 1 && reason.includes('unknown method')) return {ok: false, error: 'unknown method: ' + method};
        return rpc(method, params);
      };
      await side.refresh(reason === 'unknown method' ? KEY : probeKey);
      const activeAfterProbe = side.active(KEY), canBegin = side.supported();
      Object.assign(window.__test.fake, {
        phase: 'choosing', sides: {left: 'final', right: 'final'}, texts: {left: '由状态轮询补回的答案', right: '另一边'},
      });
      await side.refresh(KEY);
      await side.refresh(KEY);
      return {activePolls, activeAfterProbe, canBegin, phase: side.view(KEY)?.phase,
        starts: window.__test.calls.filter(c => c.method === action).length,
        native: window.__test.calls.filter(c => c.method === 'native-send').length};
    }, {KEY, action, reason});
    assert.deepEqual(observed, {activePolls: reason === 'unsupported' ? 2 : 1, activeAfterProbe: true,
      canBegin: false, phase: reason === 'unsupported' ? 'choosing' : 'running', starts: 1, native: 0});
    await until(page, () => document.querySelector('.pinkie-sbs-toggle')?.disabled);
    if (reason === 'unsupported') {
      await until(page, () => document.querySelector('.pinkie-sbs__text[data-side="left"]')?.textContent === '由状态轮询补回的答案');
      assert.equal(await page.locator('.pinkie-sbs__discard').isEnabled(), true);
    }
  });
}

for (const scenario of ['拒绝', '能力撤回', '断线', '空回执', '无活动', '已受理', '新正文', '改后写回', '切会话', '同名草稿换会话', '仅状态变化']) {
  test(`并排答：${scenario}，只在原会话原草稿明确受理后清空（${engine}）`, {timeout: 30_000}, async t => {
    const page = await open(t), input = page.locator('#pane textarea');
    await page.evaluate(({action, scenario}) => {
      const rpc = window.__laolaoSidebar.gwRequest;
      window.__laolaoSidebar.gwRequest = async (method, params) => {
        if (method !== action) return rpc(method, params);
        window.__test.sent = [...(window.__test.sent || []), params];
        await new Promise(resolve => { window.__test.release = resolve; });
        if (scenario === '拒绝') return {ok: false, error: '先在这个会话里发一句，再用并排答'};
        if (scenario === '能力撤回') return {ok: false, supported: false, error: '这一版还不能限制工具，并排答暂不可用'};
        if (scenario === '断线') throw new Error('已断线');
        if (scenario === '空回执') return {};
        if (scenario === '无活动') return {ok: true, active: false, phase: 'none'};
        return rpc(method, params);
      };
    }, {action, scenario});
    await page.locator('.pinkie-tray-btn').click();
    await page.locator(tray).click();
    await page.keyboard.press('Escape');
    await until(page, () => document.querySelector('.pinkie-sbs-toggle')?.getAttribute('aria-pressed') === 'true');
    await input.fill(draft);
    if (scenario === '已受理') await page.locator('.chat-send-btn').click();
    else await input.press('Enter');
    await until(page, () => typeof window.__test.release === 'function');
    const content = () => page.evaluate(() => [document.querySelector('#pane textarea').value, document.querySelector('#pane').state.chatMessage]);
    assert.deepEqual(await content(), [draft, draft], '发起请求不是受理');
    await input.press('Enter');
    if (scenario === '新正文' || scenario === '改后写回') await input.fill('新草稿');
    if (scenario === '改后写回') await input.fill(draft);
    await page.evaluate(scenario => {
      const pane = document.querySelector('#pane');
      if (scenario === '仅状态变化') pane.state.chatMessage = '本地刚更新的草稿';
      if (scenario === '切会话' || scenario === '同名草稿换会话') {
        pane.state.sessionKey = 'agent:main:other';
        if (scenario === '切会话') {
          history.replaceState({}, '', '?session=agent:main:other');
          window.dispatchEvent(new CustomEvent('pinkie:session-selected'));
        }
      }
      window.__test.release();
    }, scenario);
    await until(page, key => window.Pinkie.sideBySide.view(key)?.phase !== 'starting', KEY);
    const expected = scenario === '已受理' ? '' : scenario === '新正文' ? '新草稿' : draft;
    assert.deepEqual(await content(), [expected, scenario === '仅状态变化' ? '本地刚更新的草稿' : expected]);
    const result = await page.evaluate(() => ({
      calls: window.__test.sent,
      native: window.__test.calls.filter(c => c.method === 'native-send').length,
      toasts: window.__test.toasts,
    }));
    assert.deepEqual(result.calls, [{key: KEY, text: draft.trim(), models: ['p/a', 'p/b']}]);
    assert.equal(result.native, 0);
    if (scenario === '拒绝') assert.ok(result.toasts.includes('先在这个会话里发一句，再用并排答'));
    assert.equal(await page.evaluate(() => window.Pinkie.sideBySide.supported()), scenario !== '能力撤回');
    if (scenario === '断线') assert.ok(result.toasts.includes('已断线'));
  });
}

for (const scenario of ['普通', '不支持', '重放前撤回', '迟拒绝', '受理', '受理前改稿']) {
  test(`首页与并排答交接：${scenario}（${engine}）`, {timeout: 30_000}, async t => {
    const {page, close} = await openFixturePage(browser, {scripts: [], mode: 'chat', nativeBoot: true});
    t.after(close);
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.evaluate(({action, scenario}) => {
      const key = 'agent:main:dashboard:blank';
      history.replaceState({}, '', '/chat?session=' + encodeURIComponent(key));
      const pane = document.querySelector('#pane'), api = window.__laolaoSidebar, rpc = api.gwRequest;
      pane.classList.add('chat-main');
      Object.assign(pane.state, {sessionKey: key, chatMessages: []});
      pane.querySelector('textarea').addEventListener('input', e => pane.handleChatDraftChange(e.target.value));
      pane.querySelector('.chat-send-btn').addEventListener('click', () => { pane.state.chatSending = true; });
      // 首页是同步脚本，先于 defer 的并排答接管首次发送，再交给同一颗按钮。
      window.Pinkie.domWatch.createObserver = () => ({watch() {}, disconnect() {}});
      api.createSession = api.navigateSession = () => { throw new Error('不该另建或切会话'); };
      window.__test.off = scenario === '不支持';
      api.gwRequest = async (method, params) => {
        if (method === 'sessions.list') return {sessions: [{key, label: '新会话'}]};
        if (method === 'chat.history') return {messages: []};
        if (method === action + '.status' && window.__test.off) return {ok: true, active: false, phase: 'none', supported: false};
        if (method === action) {
          window.__test.count = (window.__test.count || 0) + 1;
          await new Promise(resolve => { window.__test.resume = resolve; });
          if (scenario === '迟拒绝') return {ok: false, error: '拒绝'};
        }
        return rpc(method, params);
      };
      if (scenario === '重放前撤回') pane.updateComplete = new Promise(resolve => { window.__test.finish = resolve; });
    }, {action, scenario});
    // Keep the same fake native pane and gateway; use the compiled startup and SBS owners.
    await page.evaluate(() => {
      const original=document.querySelector('#pane'), pane=document.createElement('div');
      pane.id=original.id; pane.className=original.className; pane.dataset.testPane='1';
      for(const key of ['active','state','handleChatDraftChange','requestUpdate','updateComplete'])pane[key]=original[key];
      pane.append(...original.childNodes); original.replaceWith(pane);
      delete window.Pinkie.domWatch; // use compiled DOM Watch with the compiled owners
      // Reserve the still-shipped deferred SBS script's slot so native yields.
      // Execute its actual bytes after startup boot, preserving original order.
      const pending=document.createElement('script');pending.id='pending-sbs';
      pending.type='application/json';pending.src='/laolao-side-by-side.js';document.head.append(pending);
    });
    await aliasNativeSessionPanes(page);
    page.setDefaultTimeout(7000);
    await bootNativeSessionTools(page,{startupHome:true});
    await page.addScriptTag({url:'/laolao-side-by-side.js'});
    await page.locator('#pending-sbs').evaluate(el=>el.remove());
    await until(page, () => window.__laolaoStartupHome.status().draft?.state === 'ready');
    const input = page.locator('#pane textarea');
    await input.fill(draft);
    if (scenario === '不支持') {
      await until(page, () => document.querySelector('.pinkie-sbs-toggle')?.disabled);
    } else {
      if (scenario !== '普通') {
        // Full native startup also boots the composer tray, which folds an
        // inactive SBS button. Its actual row forwards to the retained toggle.
        await page.locator('.pinkie-tray-btn').click();
        await page.locator(tray).click();
        await page.keyboard.press('Escape');
        await until(page,()=>document.querySelector('.pinkie-sbs-toggle')?.getAttribute('aria-pressed')==='true');
      }
      await input.press('Enter');
      if (scenario === '重放前撤回') {
        await page.evaluate(async () => {
          window.__test.off = true;
          await window.Pinkie.sideBySide.refresh(document.querySelector('#pane').state.sessionKey);
          window.__test.finish();
        });
      }
      await until(page, () => !window.__laolaoStartupHome.busy);
      assert.equal(await input.isEditable(), true);
      if (!['普通', '重放前撤回'].includes(scenario)) {
        assert.equal(await input.inputValue(), draft);
        await input.press('Enter');
        if (scenario === '受理前改稿') await input.fill('替换的新正文');
        await page.evaluate(() => window.__test.resume());
        await until(page, () => window.Pinkie.sideBySide.view(document.querySelector('#pane').state.sessionKey)?.phase !== 'starting');
      }
    }
    const count = await page.evaluate(() => [window.__test.calls.filter(c => c.method === 'native-send').length, window.__test.count || 0]);
    assert.deepEqual(count, [Number(scenario === '普通'), Number(['迟拒绝', '受理', '受理前改稿'].includes(scenario))]);
    if (scenario !== '普通') assert.equal(await input.inputValue(), scenario === '受理' ? '' : scenario === '受理前改稿' ? '替换的新正文' : draft);
    assert.deepEqual(errors, []);
  });
}
