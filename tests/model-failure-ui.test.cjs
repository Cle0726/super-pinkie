const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (rel) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');

test('native model notices distinguish configuration, rate limits and missing models', async t => {
  const {playwright} = await import('../tools/study-desk/harness.mjs');
  const {bootControlUi} = await import('./helpers/control-ui-native.mjs');
  const browser = await playwright()[process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium'].launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.route('http://notice.test/**', route => route.fulfill({contentType: 'text/html', body: '<!doctype html><html data-laolao-mode="chat"><body></body></html>'}));
  await page.goto('http://notice.test/');
  await bootControlUi(page, () => typeof window.__pinkieBiqiTranslateNotice === 'function');
  const errors = ['503 auth_unavailable: no auth available', '429 Too Many Requests', '503 Service Unavailable',
    'Agent failed before reply: The selected model was not found by the provider. Check the model id or choose a different model.'];
  const [account, limited, busy, missing] = await page.evaluate(list => list.map(raw => window.__pinkieBiqiTranslateNotice(raw)), errors);
  assert.match(account, /用不了/);
  assert.doesNotMatch(account, /太忙|稍等|稍后/);
  assert.match(limited, /排队/);
  assert.match(busy, /太忙/);
  assert.match(missing, /找不到这个模型/);
  assert.doesNotMatch(missing, /文件/);

  for (const raw of [errors[0], errors[3]]) {
    await page.evaluate(text => {
      const pane = document.createElement('openclaw-chat-pane');
      pane.innerHTML = '<div class="callout danger callout--dismissible"><div class="callout__content"></div></div><div class="chat-thread-inner"></div>';
      pane.querySelector('.callout__content').textContent = text;
      document.body.replaceChildren(pane);
    }, raw);
    const banner = page.locator('openclaw-chat-pane .callout');
    await banner.waitFor({state: 'visible', timeout: 3000});
    await page.locator('.chat-thread-inner').evaluate(thread => {
      thread.innerHTML = '<div class="chat-group assistant"><div class="chat-bubble"><div class="chat-text">这次回复没能完成：模型那边太忙了。</div></div></div>';
    });
    await page.waitForFunction(() => document.querySelector('.callout[data-pinkie-dup]'), null, {timeout: 3000});
    assert.equal(await banner.isVisible(), false);
  }
});

test('the failure card explains the reason and offers a usable model, except when it is just busy', async () => {
  const source = read('ui/injections/laolao-message-actions.js');
  const say = vm.runInNewContext(`(${/const FAILURE_SAY = (\{[\s\S]*?\n  \});/.exec(source)[1]})`);
  assert.match(say.account('Gemini 3.8 Flash'), /「Gemini 3\.8 Flash」现在用不了：.*没有可用的账号.*不会好/);
  assert.match(say.busy('Grok 4.5'), /过一会儿/);
  // 未知错误包含服务已收到请求但拒答，以及回到一半中断，不冒充网络错误。
  assert.match(say.other('Grok 4.5'), /「Grok 4\.5」这次没能完成回复/);
  assert.doesNotMatch(say.other('Grok 4.5'), /没连上|网络|代理/);
  assert.match(say.network('Grok 4.5'), /网络断了一下/);
  assert.match(source, /pinkie\.model\.failure/);
  assert.match(source, /`换成 \$\{next\} 再发一次`/);
  assert.match(source, /failure\.kind !== 'busy'/);
  assert.match(source, /'sessions\.patch', \{key, \.\.\.\(agentId \? \{agentId\} : \{\}\), model\}/);
  assert.match(source, /'pinkie\.chat\.regenerate', \{entryId: userId, model\}/);
  const {nativeSkinRules, selectorKey} = await import('./helpers/native-skin-style.mjs');
  const rules = (await nativeSkinRules()).filter(rule => selectorKey(rule.selector) === selectorKey('.chat-bubble[data-pinkie-fail] > .chat-text'));
  assert.equal(rules.length, 1);
  assert.equal(rules[0].decl.display, 'none');
});

test('the plugin answers pinkie.model.failure and ships model-health.mjs', () => {
  const index = read('services/mode-architecture/index.mjs');
  assert.match(index, /registerGatewayMethod\('pinkie\.model\.failure'/);
  assert.match(index, /modelHealth\.turnEnded\(/);
  assert.match(read('services/mode-architecture/setup.py'), /"model-health\.mjs"/);
  assert.match(read('installer/macos/apply-theme.sh'), / model-health\.mjs /);
});

test('a retried send (two live user entries, same time and idempotencyKey) resolves to the later one', () => {
  const source = read('ui/injections/laolao-message-actions.js');
  const body = /function historyItem\(messageId, history\) \{[\s\S]*?\n  \}\n/.exec(source)[0];
  const historyItem = vm.runInNewContext(`(${body.replace(/^function historyItem/, 'function')})`);
  const send = {idempotencyKey: 'k:user'};
  const history = [{role: 'user', timestamp: 5}, {role: 'user', timestamp: 9, __openclaw: {id: 'a1', ...send}},
    {role: 'user', timestamp: 9, __openclaw: {id: 'a2', ...send}}, {role: 'assistant', timestamp: 12, __openclaw: {id: 'b'}}];
  assert.equal(historyItem('msg:user:9:0', history).__openclaw.id, 'a2');
  const different = [{role: 'user', timestamp: 9, __openclaw: {id: 'a1', idempotencyKey: 'x'}}, {role: 'user', timestamp: 9, __openclaw: {id: 'a2', idempotencyKey: 'y'}}];
  assert.equal(historyItem('msg:user:9:0', different), null);
  assert.equal(historyItem('msg:assistant:12:3', history).__openclaw.id, 'b');
});
