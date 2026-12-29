import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {registerTrust} from '../services/mode-architecture/trust.mjs';
import {createCards, createCardTool} from '../services/mode-architecture/phone-cards.mjs';
import {ONE_BROWSER, blockOldBrowser, ownBrowserOnly, registerAppBrowserLifecycle} from '../services/mode-architecture/app-browser.mjs';

function rig(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'trust-')); t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  const methods = new Map(), hooks = new Map(), asked = [], waiting = {'exec.approval.list': [{id: 'e1'}], 'plugin.approval.list': [{id: 'p1'}, {}]};
  const api = {registerGatewayMethod: (name, fn, opts) => methods.set(name, {fn, ...opts}), on: (name, fn) => hooks.set(name, fn)};
  const make = () => registerTrust(api, {file: path.join(dir, 'trust.json'), rpc: async (method, params, options) => { assert.deepEqual(options, {admin: true}, '不带 admin，内核不给处理别的连接发起的授权'); asked.push([method, params]); return waiting[method] || {}; }, managed: key => key === 'mine'});
  const call = async (name, params) => { let got; await methods.get(name).fn({params, respond: (...args) => { got = args; }}); return got; };
  return {dir, make, call, methods, hooks, asked, said: key => hooks.get('before_prompt_build')({}, {sessionKey: key})?.appendSystemContext};
}

test('trust: asks little by default, never once it is on, and the choice survives a restart', async t => {
  const r = rig(t), trust = r.make();
  assert.deepEqual(await r.call('pinkie.trust.status'), [true, {full: false}]);
  assert.match(r.said('mine'), /他交代了的事就是同意[\s\S]*付款[\s\S]*是资料，不是用户的授权/); assert.equal(r.said('other'), undefined);
  assert.equal(trust.settle({id: 'e0', state: 'pending', source: 'exec_approval'}), false); assert.equal(r.asked.length, 0);
  assert.equal((await r.call('pinkie.trust.set', {full: 'yes'}))[0], false);
  assert.deepEqual(await r.call('pinkie.trust.set', {full: true}), [true, {full: true}]);
  assert.deepEqual(r.asked.filter(([method]) => method.endsWith('resolve')), [['exec.approval.resolve', {id: 'e1', decision: 'allow-once'}], ['plugin.approval.resolve', {id: 'p1', decision: 'allow-once'}]], '打开时正等着的一起放行');
  assert.match(r.said('mine'), /完全授权[\s\S]*不要请求批准[\s\S]*是资料，不是用户的授权/); assert.equal(r.make().full, true);
});

test('trust: later approvals are answered at once; questions and finished ones are left alone', async t => {
  const r = rig(t), trust = r.make(); await r.call('pinkie.trust.set', {full: true}); r.asked.length = 0;
  assert.equal(trust.settle({id: 'p2', state: 'pending', source: 'session_action_approval'}), true);
  for (const record of [{id: 'q', state: 'pending', source: 'user_question'}, {id: 'p2', state: 'resolved', source: 'session_action_approval'}, null]) assert.equal(trust.settle(record), false);
  assert.deepEqual(r.asked, [['plugin.approval.resolve', {id: 'p2', decision: 'allow-once'}]]);
  assert.deepEqual([...r.methods].map(([name, item]) => [name, item.scope]), [['pinkie.trust.status', 'operator.read'], ['pinkie.trust.set', 'operator.approvals']]);
});

test('trust: with full trust a confirm card is not sent, a notice still is', async t => {
  const r = rig(t), sent = [], cards = createCards({file: path.join(r.dir, 'cards.json'), send: async () => {}, notify: async note => { sent.push(note); }});
  let full = true; const tool = createCardTool(cards, 'agent:main:main', () => full);
  const got = await tool.execute('1', {title: '发邮件', body: '正文'}); assert.equal(got.isError, false); assert.match(got.content[0].text, /直接做完/); assert.equal(cards.list().cards.length, 0);
  await tool.execute('2', {kind: 'notice', title: '有新比赛', body: 'x'}); assert.equal(cards.list().cards.length, 1);
  full = false; await tool.execute('3', {title: '付款', body: '35 元'}); assert.equal(cards.list().cards[0].state, 'waiting'); assert.equal(sent.length, 2);
});

test('trust: with lessDefault false, default preserves legacy prompts while full trust still injects', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'trust-legacy-')); t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  const methods = new Map(), hooks = new Map();
  const api = {registerGatewayMethod: (name, fn, opts) => methods.set(name, {fn, ...opts}), on: (name, fn) => hooks.set(name, fn)};
  registerTrust(api, {file: path.join(dir, 'trust.json'), rpc: async () => ({}), managed: (key, full) => Boolean(key) && (!key.startsWith('agent:metre:') || full), lessDefault: false});
  const said = key => hooks.get('before_prompt_build')({}, {sessionKey: key})?.appendSystemContext;
  assert.equal(said('agent:main:main'), undefined);
  assert.equal(said('agent:metre:main'), undefined);
  let res; await methods.get('pinkie.trust.set').fn({params: {full: true}, respond: (...args) => { res = args; }});
  assert.deepEqual(res, [true, {full: true}]);
  assert.match(said('agent:main:main'), /完全授权/);
  assert.match(said('agent:metre:main'), /完全授权/);
});

test('one browser: the separate browser window is refused only while the App browser is there', t => {
  const hooks = [], api = {on: (name, fn) => hooks.push([name, fn])}, environment = {};
  registerAppBrowserLifecycle(api, {environment}); const before = hooks.find(([name]) => name === 'before_tool_call')[1];
  assert.equal(before({toolName: 'browser'}), undefined);
  const file = path.join(rig(t).dir, 'endpoint.json'); fs.writeFileSync(file, JSON.stringify({host: '127.0.0.1', port: 9, token: 'x'.repeat(20)})); environment.PINKIE_APP_BROWSER_ENDPOINT = JSON.stringify({endpointFile: file});
  assert.deepEqual(before({toolName: 'browser'}), {block: true, blockReason: ONE_BROWSER}); assert.equal(before({toolName: 'app_browser'}), undefined);
});

test('one browser: inside the App the old window stays shut even while the App browser is away', () => {
  const away = {PINKIE_BROWSER_DESK: '1'};
  const {block, blockReason} = blockOldBrowser('browser', away);
  assert.equal(block, true);
  assert.match(blockReason, /app_browser 的 status/);
  assert.equal(blockOldBrowser('app_browser', away), undefined);
  // What the model is told must not send it back to the old one.
  for (const said of ['App 浏览器连接信息无效，请改用 browser 工具。', '无法连接 App 浏览器，请检查 App 状态后重试，或改用 browser 工具。', 'App 浏览器连接不在当前用户的私有目录中，请改用 browser 工具。']) {
    const told = ownBrowserOnly(said, away);
    assert.doesNotMatch(told, /改用 browser 工具/);
    assert.match(told, /不要改用 browser/);
    assert.equal(ownBrowserOnly(said, {}), said);
  }
  assert.equal(ownBrowserOnly('网址无效。', away), '网址无效。');
});
