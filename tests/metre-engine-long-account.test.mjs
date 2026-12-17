import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import {playwright} from '../tools/study-desk/harness.mjs';

const read = file => fs.readFileSync(new URL('../ui/injections/' + file, import.meta.url), 'utf8');
const script = read('laolao-metre-engine.js');
const css = read('laolao-metre-engine.css');

test('Metre engine: long account and model names fit the dock and stay readable in both menus', {timeout: 50_000}, async t => {
  const engine = process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium';
  const browser = await playwright()[engine].launch({headless: true});
  t.after(() => browser.close());
  const page = await browser.newPage({viewport: {width: 320, height: 800}, reducedMotion: 'reduce'});
  const origin = 'http://127.0.0.1:30220';
  await page.route('**/*', route => route.request().url().startsWith(origin + '/chat?')
    ? route.fulfill({contentType: 'text/html', body: `<!doctype html><html data-laolao-mode="metre"><style>
        *{box-sizing:border-box} body{margin:0} .chat-main{position:relative;height:100vh}
        ${css}</style><body><div class="chat-main"></div></body></html>`})
    : route.abort());
  await page.goto(origin + '/chat?session=agent%3Ametre%3Awidth');
  const account = 'Codex · ' + 'W'.repeat(40);
  const model = 'x'.repeat(120);
  await page.evaluate(({account, model}) => {
    const engines = [{id: 'codex', name: 'Codex', state: 'ready'},
      {id: 'codex-2', name: account, state: 'ready', models: [{slug: model, name: model}]},
      {id: 'codex-3', name: 'Codex · ' + 'Q'.repeat(40), state: 'signin', text: '还没登录'}];
    window.__laolaoSidebar = {gwRequest: async (method, params) => {
      if (method === 'pinkie.engines.catalog') return {enabled: true, running: true, engines};
      if (method !== 'pinkie.engines.session') return {};
      const long = document.body.dataset.long === 'yes';
      return {sessionKey: params.sessionKey, pref: {engine: long ? 'codex-2' : 'codex', model: long ? model : 'Sample Model 4.6', threadId: 'demo', task: true, parentKey: 'agent:metre:parent'},
        summary: {status: 'done', changes: [], items: []}};
    }};
  }, {account, model});
  await page.addScriptTag({content: script});
  const chip = page.locator('.pk-eng-controls__left > .pk-eng-chip').first();
  const menu = page.locator('.pk-eng-menu');
  const checked = menu.locator('[role=menuitemradio][aria-checked=true]');
  const inspect = async expected => {
    await checked.focus();
    await checked.scrollIntoViewIfNeeded();
    assert.equal(await checked.locator('.pk-eng-menu__name').textContent(), expected);
    assert.deepEqual(await menu.evaluate(n => {
      const r = n.getBoundingClientRect(), body = n.querySelector('.pk-eng-menu__body');
      const item = n.querySelector('[aria-checked=true]');
      const range = document.createRange();
      range.selectNodeContents(item.querySelector('.pk-eng-menu__name'));
      const last = [...range.getClientRects()].at(-1);
      return [r.left >= 0 && r.right <= innerWidth, body.scrollWidth <= body.clientWidth,
        n.scrollWidth <= n.clientWidth, item.contains(document.elementFromPoint(last.right - 1, last.top + last.height / 2))];
    }), [true, true, true, true], 'menu, list and last letter stay inside the visible option');
  };
  assert.equal(await chip.locator('.pk-eng-chip__name').textContent(), 'Codex');
  assert.equal(await chip.locator('.pk-eng-chip__model').textContent(), 'Sample Model 4.6');
  assert.ok(await chip.locator('.pk-eng-chip__name, .pk-eng-chip__model').evaluateAll(nodes => nodes.every(n => n.scrollWidth <= n.clientWidth)));
  await page.evaluate(() => { document.body.dataset.long = 'yes'; document.dispatchEvent(new Event('visibilitychange')); });
  await chip.getByText(account, {exact: true}).waitFor();
  assert.equal(await chip.locator('.pk-eng-chip__model').textContent(), model);
  for (const width of [320, 390, 560]) {
    await page.setViewportSize({width, height: 800});
    assert.ok(await chip.evaluate(n => {
      const bounds = n.closest('.pk-eng-dock').getBoundingClientRect(), r = n.getBoundingClientRect();
      return r.left >= bounds.left && r.right <= bounds.right && [...n.children].every(el => el.getBoundingClientRect().width > 0);
    }), `account, model and caret fit the dock at ${width}px`);
    assert.ok(await page.locator('.pk-eng-scroll').evaluate(n => n.scrollWidth <= n.clientWidth), 'task banner and empty-state title wrap');
    if (width === 320) await chip.press('Enter'); else await chip.click();
    await inspect(account);
    if (width === 320) await checked.press('Enter'); else await checked.click();
    await menu.locator('.pk-eng-menu__sub').waitFor();
    await inspect(model);
    await page.keyboard.press('Escape');
    assert.equal(await menu.count(), 0);
  }
});
