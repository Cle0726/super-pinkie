// Real browser, local DOM and synthetic session hits only. Never contact a gateway.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {after, before, test} from 'node:test';
import {playwright} from '../tools/study-desk/harness.mjs';

const source = readFileSync(new URL('../ui/injections/laolao-session-list.js', import.meta.url), 'utf8');
const engine = process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium';
const opener = '.pinkie-sidebar-entry--search';
const input = '.pinkie-session-search-input';
const filter = '.pinkie-session-search-filter input';
const rows = '.pinkie-session-search-result';
let browser;

before(async () => {
  browser = await playwright()[engine].launch({headless: true});
}, {timeout: 120_000});
after(async () => { await browser?.close(); });

async function open(t) {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  t.after(async () => { await page.close(); assert.deepEqual(errors, []); });
  await page.route('**/*', route => { errors.push('unexpected network request'); return route.abort(); });
  await page.setContent('<section id="sidebar"></section><button id="outside">Other</button>');
  await page.addScriptTag({content: source});
  await page.evaluate(() => {
    const hits = ['one', 'two'].map(title => ({key: 'agent:chat:' + title, title}));
    window.navigationLog = [];
    window.renderList = (mode = 'chat') => window.PinkieSessionList.render(document.querySelector('#sidebar'), {
      mode, agentId: 'chat', currentKey: 'agent:chat:current',
      state: {pins: [], collapsed: {__recent: true}, projects: {}, projectFolders: {}},
      async gwRequest(method) {
        if (method === 'sessions.list') return {sessions: []};
        if (method === 'pinkie.session.search') return {ok: true, results: hits};
        return {rows: {}};
      },
      navigateSession(key) { window.navigationLog.push(key); document.querySelector('#outside').focus(); },
      toast() {},
    });
    window.renderList();
  });
  await page.locator(opener).press('Enter');
  await page.locator(input).waitFor();
  assert.equal(await page.locator(input).evaluate(el => document.activeElement === el), true);
  return page;
}

const focused = (page, selector) => page.evaluate(s => document.activeElement.matches(s), selector);

test('session search: Escape returns to the current sidebar control, including after redraw', async t => {
  const page = await open(t);
  await page.keyboard.press('Escape');
  assert.ok(await focused(page, opener));
  await page.locator(opener).click();
  await page.evaluate(() => {
    document.querySelector('#sidebar').replaceChildren();
    window.renderList();
  });
  await page.keyboard.press('Tab');
  await page.keyboard.press('Escape');
  assert.equal(await page.locator(input).count(), 0);
  assert.ok(await focused(page, opener));
});

test('session search: Tab wraps in both directions with no hits and after the results change', async t => {
  const page = await open(t);
  await page.keyboard.press('Shift+Tab');
  assert.ok(await focused(page, filter));
  await page.keyboard.press('Tab');
  assert.ok(await focused(page, input));
  await page.locator(input).fill('local');
  await page.locator(rows).last().waitFor();
  await page.keyboard.press('Shift+Tab');
  assert.ok(await focused(page, rows + ':last-child[aria-selected="true"]'));
  await page.keyboard.press('ArrowDown');
  assert.ok(await focused(page, rows + ':first-child[aria-selected="true"]'));
  await page.keyboard.press('ArrowUp');
  assert.ok(await focused(page, rows + ':last-child[aria-selected="true"]'));
  await page.keyboard.press('Tab');
  assert.ok(await focused(page, input));
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  assert.ok(await focused(page, rows + ':first-child'));
  await page.keyboard.press('ArrowDown');
  assert.ok(await focused(page, rows + ':last-child'));
  await page.keyboard.press('Enter');
  assert.deepEqual(await page.evaluate(() => window.navigationLog), ['agent:chat:two']);
  assert.ok(await focused(page, '#outside'));
});

test('session search: composition, an already handled Escape and external focus stay with their owner', async t => {
  const page = await open(t);
  for (const init of [{isComposing: true}, {keyCode: 229}, {handled: true}]) {
    const untouched = await page.locator(input).evaluate((el, init) => {
      const event = new KeyboardEvent('keydown', {key: 'Escape', bubbles: true, cancelable: true, ...init});
      if (init.keyCode) Object.defineProperty(event, 'keyCode', {value: init.keyCode});
      if (init.handled) event.preventDefault();
      el.dispatchEvent(event);
      return el === document.activeElement && event.defaultPrevented === Boolean(init.handled);
    }, init);
    assert.ok(untouched);
  }
  await page.locator('#outside').focus();
  await page.keyboard.press('Escape');
  assert.equal(await page.locator(input).count(), 0);
  assert.ok(await focused(page, '#outside'));
});

test('session search: opening a hit never refocuses the sidebar before navigating', async t => {
  const page = await open(t);
  await page.locator(opener).evaluate(button => button.addEventListener('focus', () => window.navigationLog.push('opener')));
  await page.locator(input).fill('local');
  await page.locator(rows).first().waitFor();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  assert.deepEqual(await page.evaluate(() => window.navigationLog), ['agent:chat:two']);
  assert.ok(await focused(page, '#outside'));
});

test('session search: a mode change does not restore the previous mode’s opener or leave an Escape handler', async t => {
  const page = await open(t);
  const state = await page.evaluate(() => {
    let restored = false;
    document.addEventListener('focusin', e => { if (e.target.matches('.pinkie-sidebar-entry--search')) restored = true; });
    window.renderList('project');
    const unhandled = document.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true, cancelable: true}));
    return {unhandled, restored};
  });
  assert.equal(await page.locator(input).count(), 0);
  assert.deepEqual(state, {unhandled: true, restored: false});
});

test('session search: hover cannot change the highlighted keyboard target, clicking still opens the pointer target', async t => {
  const page = await open(t);
  for (const action of ['enter', 'click']) {
    if (action === 'click') await page.locator(opener).click();
    await page.locator(input).fill('local');
    await page.locator(rows).last().waitFor();
    await page.keyboard.press('Shift+Tab');
    const first = page.locator(rows).first();
    await first.hover();
    assert.ok(await focused(page, rows + ':last-child[aria-selected="true"]'));
    if (action === 'enter') await page.keyboard.press('Enter');
    else await first.click();
    assert.ok(await focused(page, '#outside'));
  }
  assert.deepEqual(await page.evaluate(() => window.navigationLog), ['agent:chat:two', 'agent:chat:one']);
});
