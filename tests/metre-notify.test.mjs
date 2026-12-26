import {test, after} from 'node:test';
import assert from 'node:assert/strict';
import {controlAssets} from '../tools/study-desk/control-assets.mjs';
import {playwright} from '../tools/study-desk/harness.mjs';
import {bootControlUi} from './helpers/control-ui-native.mjs';

const CUR = 'agent:metre:dashboard:cur1';
const BG = 'agent:metre:dashboard:bg01';
const TEXT = '清单整理好了，放在 docs/release.md。';
let browser;
after(async () => browser?.close());

async function run(t, options = {}) {
  browser ??= await playwright()[process.env.PINKIE_VISUAL_ENGINE || 'chromium'].launch();
  const page = await browser.newPage();
  t.after(() => page.close());
  const now = 1800000000000;
  await page.clock.install({time: new Date(now)});
  await page.route('http://pinkie.test/**', route => route.fulfill({
    contentType: 'text/html; charset=utf-8',
    body: `<!doctype html><html data-laolao-mode="metre"><head><meta charset="utf-8"></head><body><div data-session-key="${BG}"><span class="sidebar-recent-session__name">整理发布清单</span></div></body></html>`,
  }));
  await page.goto('http://pinkie.test/chat?session=' + encodeURIComponent(options.current || CUR));
  await page.evaluate(() => localStorage.setItem('laolao:active-mode', 'metre'));
  await bootControlUi(page, () => window.Pinkie?.metreNotify);
  // Isolate the shared notification policy from the event handlers for other agents.
  const policy = await page.evaluateHandle(() => {
    const frame = document.createElement('iframe');
    frame.hidden = true;
    document.body.append(frame);
    return frame;
  });
  const frame = await policy.asElement().contentFrame();
  const {entry} = await controlAssets();
  // Load the same compiled native entry in the policy iframe. Keep its event
  // target separate from the Metre fixture, exactly as the old test did.
  await frame.addScriptTag({type: 'module', url: new URL(entry, page.url()).href});
  await frame.waitForFunction(() => window.__pinkieRunNotify?.[Symbol.for('cle-core.run-notify.native')] === true);
  await page.evaluate(({options, policy}) => {
    const shared = policy.contentWindow.__pinkieRunNotify;
    document.title = 'Metre';
    Object.defineProperty(document, 'hidden', {configurable: true, value: options.hidden ?? true});
    document.documentElement.dataset.laolaoMode = options.mode || 'metre';
    const result = window.notifyResult = {patches: [], notes: [], native: [], attention: [], opened: [], changes: 0};
    window.__laolaoSidebar = {gwRequest: async (method, params) => {
      if (method === 'sessions.patch') result.patches.push(params);
      return {ok: true};
    }};
    window.addEventListener('laolao:sessions-changed', () => result.changes++);
    window.addEventListener('pinkie:open-session-in-mode', e => result.opened.push(e.detail.sessionKey));
    window.webkit = {messageHandlers: {laolaoWindowControl: {postMessage: m => result.attention.push(m)}}};
    if (options.native) window.webkit.messageHandlers.pinkieNotify = {postMessage: m => result.native.push(m)};
    window.Notification = class extends EventTarget {
      static permission = 'granted';
      constructor(title, {body}) { super(); result.notes.push({title, body}); window.latestNote = this; }
    };
    window.__pinkieRunNotify = {decide: shared.decide, prefs: shared.prefs, notify: options.notify};
  }, {options, policy});
  const args = {sessionKey: options.key || BG, runId: 'r1'};
  const fire = (event, payload) => page.evaluate(detail => {
    dispatchEvent(new CustomEvent('pinkie:gateway-event', {detail}));
  }, {event, payload: {...args, ...payload}});
  await fire('agent', {stream: 'lifecycle', data: {phase: 'start'}});
  await page.clock.fastForward(options.ms ?? 70000);
  if (options.recovered) {
    await page.evaluate(args => {
      const detail = {...args, outcome: 'done', text: '都做完了。', startedAt: Date.now() - 120000};
      for (let i = 0; i < 2; i++) dispatchEvent(new CustomEvent('pinkie:run-recovered', {detail}));
    }, args);
  } else if (options.end) {
    await fire('agent', {stream: 'lifecycle', data: {phase: 'end'}});
    assert.equal(await page.evaluate(() => window.notifyResult.notes.length), 0);
    await page.clock.fastForward(2600);
  } else {
    const final = {state: options.state || 'final', message: {role: 'assistant', content: [{type: 'text', text: TEXT + '另外补了两条。'}]}};
    await fire('chat', final);
    await fire('chat', final);
  }
  return page.evaluate(() => {
    const title = document.title;
    window.latestNote?.dispatchEvent(new Event('click'));
    Object.defineProperty(document, 'hidden', {value: false});
    document.dispatchEvent(new Event('visibilitychange'));
    return {...window.notifyResult, title, restored: document.title};
  });
}

test('可见窗口只标记未读，短任务不发系统通知', async t => {
  const visible = await run(t, {hidden: false, ms: 5000});
  assert.deepEqual(visible.patches, [{key: BG, agentId: 'metre', unread: true}]);
  assert.ok(visible.changes);
  assert.equal(visible.notes.length + visible.attention.length, 0);
  assert.equal(visible.title, 'Metre');
  const short = await run(t, {ms: 10000});
  assert.equal(short.patches.length, 1);
  assert.equal(short.notes.length, 0);
  assert.equal(short.title, '✓ Metre');
});

test('重复完成只通知一次，点击返回会话，窗口恢复时清标题', async t => {
  const result = await run(t);
  assert.deepEqual(result.notes, [{title: '整理发布清单', body: TEXT}]);
  assert.equal(result.patches.length, 1);
  assert.equal(result.attention.filter(m => m.action === 'attention').length, 1);
  assert.deepEqual(result.opened, [BG]);
  assert.equal(result.title, '✓ Metre');
  assert.equal(result.restored, 'Metre');
});

test('桌面桥接和关闭通知的设置', async t => {
  const native = await run(t, {native: true});
  assert.deepEqual(native.native, [{title: '整理发布清单', body: TEXT, sessionKey: BG}]);
  assert.equal(native.notes.length, 0);
  const off = await run(t, {notify: {done: false, waiting: true}});
  assert.equal(off.notes.length, 0);
  assert.equal(off.patches.length, 1);
});

test('错误、只有生命周期结束和离线恢复', async t => {
  const error = await run(t, {state: 'error'});
  assert.equal(error.notes[0].body, 'Metre 这一轮没做完，回来看看');
  assert.match(error.title, /^! /);
  const end = await run(t, {end: true});
  assert.equal(end.notes.length, 1);
  assert.equal(end.notes[0].body, 'Metre 这一轮做完了');
  const recovered = await run(t, {recovered: true});
  assert.equal(recovered.notes.length, 1);
  assert.equal(recovered.patches.length, 1);
});

test('当前会话和其他模式不标记', async t => {
  for (const options of [{current: BG, hidden: false}, {key: 'agent:project:dashboard:p1'}, ...['chat', 'project', 'thinking', 'learning', 'unrestricted'].map(mode => ({mode}))]) {
    const result = await run(t, options);
    assert.equal(result.patches.length + result.notes.length, 0, JSON.stringify(options));
    assert.doesNotMatch(result.title, /^[✓!] /);
  }
});
