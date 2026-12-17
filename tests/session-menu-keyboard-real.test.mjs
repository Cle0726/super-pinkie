// Real sidebar script and keyboard events. Only the callers are fixtures; never activate a menu command.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {after, before, test} from 'node:test';
import {playwright} from '../tools/study-desk/harness.mjs';

const source = readFileSync(new URL('../ui/injections/laolao-sidebar.js', import.meta.url), 'utf8');
let browser;
before(async () => {
  browser = await playwright()[process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium'].launch({headless: true});
}, {timeout: 120_000});
after(async () => { await browser?.close(); });

async function fixture(t, width = 1280) {
  const page = await browser.newPage({viewport: {width, height: 800}});
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/*', route => {
    if (route.request().isNavigationRequest() && new URL(route.request().url()).origin === 'https://test.invalid') {
      return route.fulfill({contentType: 'text/html', body: `
        <openclaw-app-shell></openclaw-app-shell><section class="sidebar-sessions"></section>
        <button id="recent" class="pinkie-recent-menu">Recent</button>
        <button id="current" class="pinkie-chat-session-menu">Current</button>
        <button id="row">Row</button><button id="other">Other</button><button id="outside">After</button>`});
    }
    errors.push('unexpected request'); return route.abort();
  });
  t.after(async () => {
    try { assert.deepEqual(errors, []); assert.deepEqual(await page.evaluate(() => window.calls), []); }
    finally { await page.close(); }
  });
  await page.goto('https://test.invalid/?session=agent:project:dashboard:menu');
  await page.evaluate(() => {
    window.calls = [];
    window.WebSocket = class { constructor() { throw new Error('unexpected connection'); } };
    window.PinkieSessionTools = {isTemp: key => key === 'temp', openExport: () => window.calls.push('export')};
    window.PinkieSessionList = {render(section, api) {
      const on = (id, handler) => { document.getElementById(id).onclick = e => handler(e.currentTarget); };
      on('recent', el => api.openRecentMenu(el, () => window.calls.push('archive')));
      on('current', el => api.sessionMenu(el, window.temp ? 'temp' : api.currentKey, 'Current', !!window.archived));
      on('row', el => api.sessionMenu(el, api.currentKey, 'Row'));
      on('other', el => window.__laolaoSidebar.openMenu(el, menu =>
        window.__laolaoSidebar.menuItem(menu, '', 'Other', () => window.calls.push('other'))));
    }};
    document.addEventListener('click', e => {
      if (e.target.closest('.laolao-menu__item')) {
        window.calls.push('command'); e.preventDefault(); e.stopImmediatePropagation();
      }
    }, true);
  });
  await page.addScriptTag({content: source});
  await page.waitForFunction(() => !!document.getElementById('recent').onclick);
  const list = page.locator('.laolao-menu'), items = list.locator('.laolao-menu__item');
  return {page, list, items, press: key => page.keyboard.press(key),
    open: (id, key = 'Enter') => page.locator('#' + id).press(key),
    focus: () => items.evaluateAll(nodes => nodes.indexOf(document.activeElement)),
    active: () => page.evaluate(() => document.activeElement.id)};
}

for (const [id, key, count, width] of [['recent', 'Enter', 3, 820], ['current', 'Space', 7, 1280]]) {
  test(id + ': keyboard entry, wrapping, Home/End and Escape without dismissing the drawer', async t => {
    const h = await fixture(t, width);
    await h.page.evaluate(() => {
      const shell = document.querySelector('openclaw-app-shell');
      shell.navDrawerOpen = true;
      shell.closeNavDrawer = () => window.calls.push('drawer closed');
    });
    await h.open(id, key);
    assert.equal(await h.items.count(), count);
    assert.equal(await h.focus(), 0);
    for (const [k, expected] of [['ArrowUp', count - 1], ['ArrowDown', 0], ['End', count - 1], ['Home', 0]]) {
      await h.press(k);
      assert.equal(await h.focus(), expected, k);
    }
    await h.items.nth(1).evaluate(el => { el.disabled = true; });
    await h.press('ArrowDown');
    assert.equal(await h.focus(), 2);
    await h.press('Escape');
    assert.equal(await h.list.count(), 0);
    assert.equal(await h.active(), id);
  });
}

test('outside focus is not reclaimed; pointer and Tab do not get trapped', async t => {
  const h = await fixture(t);
  await h.open('current');
  await h.page.locator('#outside').focus();
  assert.equal(await h.list.count(), 0);
  await h.press('Escape');
  assert.equal(await h.active(), 'outside');
  await h.open('recent');
  await h.press('Shift+Tab');
  assert.equal(await h.list.count(), 0);
  assert.equal(await h.active(), 'outside');
  await h.open('current');
  await h.page.locator('#outside').click();
  assert.equal(await h.list.count(), 0);
  assert.notEqual(await h.active(), 'current');
});

test('forward Tab and a transient blur do not leave an orphan; pointer entry does not steal focus', async t => {
  const h = await fixture(t);
  await h.page.locator('#recent').click();
  assert.equal(await h.focus(), -1);
  await h.page.locator('#outside').click();
  await h.open('recent');
  await h.press('Tab');
  assert.equal(await h.focus(), 1);
  await h.press('Tab');
  assert.equal(await h.focus(), 2);
  await h.press('Tab');
  // Some engines transfer focus to browser chrome first (relatedTarget === null).
  await h.page.locator('#outside').focus();
  assert.equal(await h.list.count(), 0);
  assert.equal(await h.active(), 'outside');
  await h.open('current');
  await h.page.evaluate(() => document.activeElement.blur());
  await h.page.locator('#outside').focus();
  assert.equal(await h.list.count(), 0);
});

test('Escape never redirects to a replacement trigger or a different session', async t => {
  const h = await fixture(t);
  await h.open('recent');
  await h.page.locator('#recent').evaluate(el => el.replaceWith(el.cloneNode(true)));
  await h.press('Escape');
  assert.equal(await h.list.count(), 0);
  assert.notEqual(await h.active(), 'recent');
  await h.open('current');
  await h.page.evaluate(() => history.pushState(null, '', '?session=agent:project:dashboard:other'));
  await h.press('Escape');
  assert.equal(await h.list.count(), 0);
  assert.notEqual(await h.active(), 'current');
});

test('modified, composing, handled keys and inline editing are not intercepted', async t => {
  const h = await fixture(t);
  await h.open('current');
  const held = await h.page.evaluate(() => document.activeElement.dispatchEvent(
    new KeyboardEvent('keydown', {key: 'Enter', repeat: true, bubbles: true, cancelable: true})));
  assert.equal(held, false, 'a held Enter must not activate the newly focused command');
  for (const flags of [{ctrlKey: true}, {metaKey: true}, {altKey: true}, {isComposing: true}, {handled: true}]) {
    const accepted = await h.page.evaluate(opts => {
      const key = new KeyboardEvent('keydown', {key: 'ArrowDown', bubbles: true, cancelable: true, ...opts});
      if (opts.handled) key.preventDefault();
      return document.activeElement.dispatchEvent(key);
    }, flags);
    assert.equal(accepted, !flags.handled);
    assert.equal(await h.focus(), 0);
  }
  await h.list.evaluate(menu => {
    const input = document.createElement('input');
    input.id = 'edit'; menu.replaceChildren(input); input.focus();
  });
  await h.press('ArrowDown');
  await h.press('Escape');
  assert.equal(await h.active(), 'edit');
  await h.press('Shift+Tab');
  assert.equal(await h.active(), 'outside');
  assert.equal(await h.list.count(), 1, 'leaving a rename input must not discard its contents');
});

test('arrows skip hidden, inert and explicitly unavailable commands', async t => {
  const h = await fixture(t);
  await h.open('current');
  await h.items.evaluateAll(nodes => {
    nodes[1].style.visibility = 'hidden';
    nodes[2].inert = true;
    nodes[3].hidden = true;
    nodes[4].setAttribute('aria-disabled', 'true');
  });
  await h.press('ArrowDown');
  assert.equal(await h.focus(), 5);
  await h.press('ArrowUp');
  assert.equal(await h.focus(), 0);
});

test('archived, temporary, sidebar row and unrelated menus keep original focus behavior', async t => {
  const h = await fixture(t);
  for (const [id, kind] of [['current', 'archived'], ['current', 'temp'], ['row'], ['other']]) {
    await h.page.evaluate(type => { window.temp = type === 'temp'; window.archived = type === 'archived'; }, kind);
    await h.open(id);
    assert.equal(await h.list.count(), 1);
    assert.equal(await h.active(), id);
    await h.press('Escape');
    assert.equal(await h.list.count(), 1);
    await h.page.evaluate(() => window.__laolaoSidebar.closeMenu());
  }
});
