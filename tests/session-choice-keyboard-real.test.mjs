// Real keyboard events, isolated composer. A selection or a preferences write is a test failure.
import assert from 'node:assert/strict';
import {after, before, test} from 'node:test';
import {playwright} from '../tools/study-desk/harness.mjs';
import {aliasNativeSessionPanes, bootNativeSessionTools} from './helpers/native-session-tools-fixture.mjs';
const chip = '.pinkie-chip--mode', menu = '.pinkie-style-menu', option = menu + ' [role="menuitemradio"]';
let browser;
before(async () => {
  browser = await playwright()[process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium'].launch({headless: true});
}, {timeout: 120_000});
after(async () => { await browser?.close(); });

async function fixture(t, mode = 'project') {
  const page = await browser.newPage({serviceWorkers:'block'});
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/*', route => {
    if (route.request().isNavigationRequest() && new URL(route.request().url()).origin === 'https://test.invalid') {
      return route.fulfill({contentType: 'text/html', body: '<div data-test-pane active><div class="agent-chat__composer-controls"></div></div><button id="outside">After</button>'});
    }
    errors.push('unexpected request: ' + new URL(route.request().url()).pathname); return route.abort();
  });
  t.after(async () => {
    try { assert.deepEqual(errors, []); assert.deepEqual(await page.evaluate(() => window.calls), []); }
    finally { await page.close(); }
  });
  await page.goto('https://test.invalid/?session=agent:' + mode + ':dashboard:choice');
  await aliasNativeSessionPanes(page);
  await page.evaluate(current => {
    document.documentElement.dataset.laolaoMode = current;
    localStorage.setItem('laolao:active-mode', current);
    localStorage.setItem('laolao.workspaceMode.v1', current);
    document.querySelector('openclaw-chat-pane').state = {sessionKey: new URL(location.href).searchParams.get('session')};
    window.calls = [];
    window.__laolaoSidebar = {mode: current, async gwRequest(method) {
      // Full packaged boot may make these read-only initial queries. Keep
      // every selection or write (including any prefs.set) a strict failure.
      if (method === 'pinkie.session.temp.list') return {ok: true, keys: []};
      const reads = ['pinkie.session.prefs.get','pinkie.shell.config.get','pinkie.feedback.status',
        'thread.events.replay','pinkie.modelSetup.list','pinkie.usage.get','pinkie.session.cards',
        'sessions.list','pinkie.session.lineage','pinkie.session.manage.cards','pinkie.artifacts.list','pinkie.guard.metreStatus','pinkie.toolTrace.list'];
      if (!reads.includes(method)) window.calls.push(method);
      return {ok: true, web: false, pace: 'fast'};
    }};
    document.addEventListener('click', e => {
      if (e.target.closest?.('.pinkie-style-menu__item,.pinkie-baton__seg')) {
        window.calls.push('selection'); e.preventDefault(); e.stopImmediatePropagation();
      }
    }, true);
  }, mode);
  await bootNativeSessionTools(page);
  await page.evaluate(() => window.PinkieSessionTools.paintChips(true));
  await page.locator(chip).waitFor();
  return {page, opener: page.locator(chip), list: page.locator(menu), items: page.locator(option),
    press: key => page.keyboard.press(key),
    focus: () => page.evaluate(s => [...document.querySelectorAll(s)].indexOf(document.activeElement), option),
    at: selector => page.evaluate(s => document.activeElement.matches(s), selector)};
}

for (const [mode, current, count] of [['project', 1, 3], ['thinking', 0, 4]]) {
  test(mode + ': arrows wrap, Home/End only move focus; Escape restores the mode chip', async t => {
    const h = await fixture(t, mode);
    await h.opener.press('Enter');
    assert.equal(await h.items.count(), count);
    assert.equal(await h.focus(), current);
    for (const [key, target] of [['ArrowDown', current + 1], ['End', count - 1], ['ArrowDown', 0], ['ArrowUp', count - 1], ['Home', 0]]) {
      await h.press(key);
      assert.equal(await h.focus(), target, key);
      assert.equal(await h.items.nth(current).getAttribute('aria-checked'), 'true');
    }
    await h.press('Escape');
    assert.equal(await h.list.count(), 0);
    assert.ok(await h.at(chip));
  });
}

test('Escape finds a same-session replacement, not an opener in a different session', async t => {
  const h = await fixture(t);
  await h.opener.press('Space');
  const first = await h.opener.elementHandle();
  await h.page.evaluate(() => window.PinkieSessionTools.paintChips(true));
  assert.ok(await first.evaluate(el => !el.isConnected));
  await h.press('Escape');
  assert.ok(await h.at(chip));
  await h.opener.press('Enter');
  await h.page.evaluate(() => history.pushState(null, '', '?session=agent:project:dashboard:other'));
  await h.press('Escape');
  assert.ok(!await h.at(chip));
});

test('external focus and pointer dismissal are not redirected back to the opener', async t => {
  const h = await fixture(t);
  await h.opener.click();
  await h.page.locator('#outside').focus();
  await h.press('ArrowDown');
  assert.ok(await h.at('#outside'));
  await h.press('Escape');
  assert.equal(await h.list.count(), 0);
  assert.ok(await h.at('#outside'));
  await h.opener.click();
  await h.page.locator('#outside').click();
  assert.equal(await h.list.count(), 0);
  assert.ok(!await h.at(chip));
});

test('composition, handled and modified keys leave focus and the menu alone', async t => {
  const h = await fixture(t);
  await h.opener.press('Space');
  for (const kind of ['composing', 'legacy', 'handled', 'modified']) {
    assert.ok(await h.items.nth(1).evaluate((item, type) => {
      const e = new KeyboardEvent('keydown', {key: 'Escape', bubbles: true, cancelable: true,
        isComposing: type === 'composing', ctrlKey: type === 'modified'});
      if (type === 'legacy') Object.defineProperty(e, 'keyCode', {value: 229});
      if (type === 'handled') e.preventDefault();
      item.dispatchEvent(e);
      return item.isConnected && document.activeElement === item && e.defaultPrevented === (type === 'handled');
    }, kind), kind);
  }
  await h.press('Escape'); assert.ok(await h.at(chip));
});

test('repeated opens route one key exactly once and skip disabled or hidden rows', async t => {
  const h = await fixture(t, 'thinking');
  await h.opener.press('Enter'); await h.opener.press('Enter');
  assert.equal(await h.list.count(), 1);
  await h.items.nth(1).evaluate(el => { el.disabled = true; });
  await h.items.nth(2).evaluate(el => { el.hidden = true; });
  await h.press('ArrowDown');
  assert.equal(await h.focus(), 3);
  await h.press('ArrowUp');
  assert.equal(await h.focus(), 0);
  await h.press('Escape');
  assert.ok(await h.at(chip));
});

test('outside the mode chip: ordinary reply style keeps its existing Tab and Escape path', async t => {
  const h = await fixture(t);
  await h.page.locator('.pinkie-chip--style').press('Enter');
  assert.equal(await h.focus(), 0);
  await h.press('ArrowDown');
  assert.equal(await h.focus(), 0);
  await h.press('Tab');
  assert.equal(await h.focus(), 1);
  await h.press('Escape');
  assert.equal(await h.list.count(), 0);
});
