import assert from 'node:assert/strict';
import test from 'node:test';
import {REPO_ROOT, installRealControlUi, launchRealBrowser, openRealScenePage, startRealUiServer} from './visual/lib/real-harness.mjs';

function initScript() {
  const fake = (id, label) => ({id, name: label, state: 'ready', enabled: true, signedIn: true, installed: true, quota: {state: 'ok'}, models: [{slug: 'synthetic-' + id, name: '测试模型 ' + label}]});
  const catalog = {enabled: true, running: true, levels: [], engines: [fake('codex', '模拟 Codex'), fake('opencode', '模拟 OpenCode'), fake('antigravity', '模拟 Antigravity')]};
  const methods = {
    'pinkie.engines.status': () => ({running: true, enabled: true}),
    'pinkie.engines.catalog': () => catalog,
    'pinkie.engines.players': () => ({players: []}),
    'pinkie.engines.session': ({sessionKey}) => ({sessionKey, pref: {engine: 'codex', model: 'synthetic-codex', threadId: 'no-live-engine', task: true, parentKey: 'agent:metre:synthetic'}, summary: {status: 'done', changes: [], items: []}}),
    'pinkie.metre.board': () => ({ok: true, overview: {state: '已完成', running: 0, limit: 8}, sessions: [], pending: [], timeline: [], changes: [], raw: [], runtime: {}}),
  };
  window.__chooserAttempts = [];
  let socket = window.WebSocket;
  Object.defineProperty(window, 'WebSocket', {configurable: true, get: () => socket, set(Cls) {
    const send = Cls.prototype.send;
    Cls.prototype.send = function chooserFixture(data) {
      let req;
      try { req = JSON.parse(data); } catch { return send.call(this, data); }
      if (req.type !== 'req') return send.call(this, data);
      const response = () => this._raw({type: 'res', id: req.id, ok: true, payload: methods[req.method](req.params || {})});
      if (Object.hasOwn(methods, req.method)) {
        if (req.method === 'pinkie.engines.players' && window.__chooserHold) window.__chooserRelease = response;
        else queueMicrotask(response);
        return;
      }
      const denied = /^(?:pinkie\.engines\.|chat\.send|terminal\.|agents\.spawn|exec\.|tools?\.(?:invoke|exec))/.test(req.method);
      if (!denied) return send.call(this, data);
      window.__chooserAttempts.push(req.method);
      queueMicrotask(() => this._raw({type: 'res', id: req.id, ok: false, error: {code: 'INVALID_REQUEST', message: 'read-only fixture'}}));
    };
    socket = Cls;
  }});
}

test('Metre 引擎选择用键盘进出两级菜单，不丢焦点也不发起任务', {timeout: 120_000}, async t => {
  const installed = installRealControlUi({repoRoot: REPO_ROOT});
  t.after(() => installed.cleanup());
  const server = await startRealUiServer({controlUiDir: installed.controlUiDir, repoRoot: REPO_ROOT, runDir: installed.runDir});
  t.after(() => server.close());
  const browser = await launchRealBrowser();
  t.after(() => browser.close());
  const {page, context} = await openRealScenePage(browser, server.origin, 'metre-board', 'day', {initScript});
  t.after(() => context.close());
  await page.setViewportSize({width: 820, height: 900});
  await page.evaluate(() => window.__pinkieMetreBoard?.close?.());
  const chip = page.locator('.pk-eng-stage .pk-eng-controls__left > .pk-eng-chip').first();
  const popup = page.locator('.pk-eng-menu');
  const radio = text => popup.getByRole('menuitemradio', {name: text});
  const expectFocus = async locator => assert.equal(await locator.evaluate(node => document.activeElement === node), true);
  await chip.focus();
  await page.keyboard.press('Enter');
  const codex = radio(/模拟 Codex/);
  const opencode = radio(/模拟 OpenCode/);
  const anti = radio(/模拟 Antigravity/);
  await codex.waitFor();
  await expectFocus(codex);
  await opencode.evaluate(button => { button.disabled = true; });
  await page.keyboard.press('ArrowDown');
  await expectFocus(anti);
  await page.keyboard.press('ArrowUp');
  await expectFocus(codex);
  await opencode.evaluate(button => { button.disabled = false; });
  await page.keyboard.press('ArrowDown');
  await expectFocus(opencode);
  await page.keyboard.press('Enter');
  const model = radio(/测试模型 模拟 OpenCode/);
  await model.waitFor();
  await expectFocus(model);
  // The shared DOM watcher wraps and sorts model buttons on a later frame.
  // Check the focused option again after it actually acquired its star.
  await popup.locator('.pk-fav-row > .pk-fav-star').waitFor();
  await expectFocus(model);
  const back = popup.getByRole('button', {name: /换引擎/});
  await page.keyboard.press('ArrowUp');
  await expectFocus(back);
  await page.keyboard.press('ArrowDown');
  await expectFocus(model);
  // Keep the submenu open across an actual dock update. Esc must return to the live chip.
  const level = await page.locator('.pk-eng-stage .pk-eng-controls__left > .pk-eng-chip--level').elementHandle();
  await page.waitForFunction(node => !node.isConnected, level);
  await expectFocus(model);
  await back.focus();
  await page.keyboard.press('Enter');
  await opencode.waitFor();
  await expectFocus(opencode);
  await page.keyboard.press('Escape');
  await popup.waitFor({state: 'detached'});
  await expectFocus(chip);

  // Leave by deliberate focus while the read-only catalog request is pending.
  // When that request returns, the completed popup must not take focus back.
  await page.evaluate(() => {
    window.__chooserHold = true;
    const outside = document.createElement('button');
    outside.id = 'test-focus-outside';
    outside.textContent = '外部焦点';
    document.body.append(outside);
  });
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => typeof window.__chooserRelease === 'function');
  const outside = page.locator('#test-focus-outside');
  await outside.focus();
  await page.evaluate(() => { window.__chooserHold = false; window.__chooserRelease(); });
  await codex.waitFor();
  await expectFocus(outside);
  await chip.click();
  await popup.waitFor({state: 'detached'});

  // The pointer can still reach the same visual model sub-menu; never select a model.
  await chip.click();
  await opencode.click();
  await model.waitFor();
  await model.focus();
  await page.keyboard.press('Escape');
  await expectFocus(chip);
  assert.deepEqual(await page.evaluate(() => window.__chooserAttempts.filter(name => !['pinkie.engines.sessions', 'exec.approval.list', 'exec.approvals.get'].includes(name))), []);
});
