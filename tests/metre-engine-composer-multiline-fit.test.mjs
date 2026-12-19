import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {launchRealBrowser} from './visual/lib/real-harness.mjs';

const asset = name => readFile(new URL('../ui/injections/laolao-metre-engine.' + name, import.meta.url), 'utf8');

test('Metre engine: a growing draft stays in its dock alongside the visible action buttons', {timeout: 40_000}, async t => {
  const [css, script] = await Promise.all([asset('css'), asset('js')]);
  const browser = await launchRealBrowser();
  t.after(() => browser.close());
  const context = await browser.newContext({reducedMotion: 'reduce', viewport: {width: 320, height: 640}});
  const page = await context.newPage();
  const url = 'http://127.0.0.1:30918/chat?session=agent%3Ametre%3Afixture';
  await page.route('**/*', route => route.request().url() === url
    ? route.fulfill({contentType: 'text/html', body: '<!doctype html><html data-laolao-mode="metre"><style>*{box-sizing:border-box}body{margin:0}.chat-main{height:100vh}</style><div class="chat-main"></div></html>'})
    : route.abort());
  await page.goto(url);
  const forbidden = [];
  await page.exposeFunction('unexpectedEngineMethod', name => forbidden.push(name));
  await page.evaluate(() => {
    window.__laolaoSidebar = {gwRequest: async (method, params) => {
      if (method === 'pinkie.engines.catalog') return {enabled: true, running: true, engines: []};
      if (method === 'pinkie.engines.sessions') return {sessions: {}};
      if (method === 'pinkie.engines.session') return {
        sessionKey: params.sessionKey, pref: {engine: 'codex', model: 'fixture', threadId: 'fixture'},
        summary: {status: document.body.dataset.threadStatus || 'running', changes: [], items: [{id: 'note', kind: 'note', text: 'Fixture receipt'}]},
      };
      await window.unexpectedEngineMethod(method);
      throw new Error('Unexpected fixture method');
    }};
  });
  await page.addStyleTag({content: css});
  await page.addScriptTag({content: script});
  const area = page.getByRole('textbox', {name: '对引擎说'});
  await area.waitFor();
  for (const width of [320, 390, 820, 1440]) {
    await page.setViewportSize({width, height: 640});
    await area.fill('one\ntwo\nthree\nfour');
    const sample = await area.evaluate(textarea => {
      const frame = textarea.closest('.pk-eng-input');
      const rect = node => {
        const r = node.getBoundingClientRect();
        return {left: r.left, right: r.right, top: r.top, bottom: r.bottom};
      };
      return {draft: rect(textarea), buttons: [...frame.querySelectorAll('button:not([hidden])')].map(rect),
        frame: rect(frame), dock: rect(frame.closest('.pk-eng-dock')), textareaHeight: textarea.clientHeight,
        grounded: textarea === document.activeElement};
    });
    assert.equal(sample.buttons.length, 3, 'running thread shows queue, stop and send');
    assert.ok(sample.grounded && sample.textareaHeight > 50, width + 'px draft should grow and keep focus');
    assert.ok(sample.draft.top >= sample.frame.top && sample.draft.bottom <= sample.frame.bottom,
      width + 'px: the whole draft must remain in its composer');
    for (const button of sample.buttons) {
      assert.ok(button.left >= sample.dock.left && button.right <= sample.dock.right &&
        button.top >= sample.frame.top && button.bottom <= sample.frame.bottom,
      width + 'px: all visible engine actions must remain inside the dock');
    }
  }
  await page.setViewportSize({width: 320, height: 640});
  await area.focus();
  for (const selector of ['.pk-eng-mode', '.pk-eng-stop', '.pk-eng-send']) {
    await page.keyboard.press('Tab');
    assert.ok(await page.locator(selector).evaluate(button => {
      const r = button.getBoundingClientRect();
      return document.activeElement === button &&
        button.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
    }), 'Tab reaches the visible control: ' + selector);
  }
  await page.evaluate(() => {
    document.body.dataset.threadStatus = 'done';
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.locator('.pk-eng-stop').waitFor({state: 'hidden'});
  assert.equal(await page.locator('.pk-eng-mode').isHidden(), true);
  assert.equal(await page.locator('.pk-eng-send').isVisible(), true);
  assert.equal(await area.inputValue(), 'one\ntwo\nthree\nfour');

  // The class is also used by account inputs and the model/settings select.
  const controls = await page.evaluate(() => ['input', 'select'].map(tag => {
    const control = Object.assign(document.createElement(tag), {className: 'pk-eng-input'});
    document.body.append(control);
    const height = control.getBoundingClientRect().height;
    control.remove();
    return height;
  }));
  assert.deepEqual(controls, [30, 30]);
  assert.deepEqual(forbidden, []);
});
