// Check keyboard focus in the real classic shell script; no menu action is allowed to run.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {after, before, test} from 'node:test';
import {playwright} from '../tools/study-desk/harness.mjs';

const shell = readFileSync(new URL('../ui/injections/laolao-classic-shell.js', import.meta.url), 'utf8');
const selector = '.laolao-footer-overflow';
const trigger = '.laolao-footer-more';
let browser;
before(async () => {
  const engine = process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium';
  browser = await playwright()[engine].launch({headless: true});
}, {timeout: 120_000});
after(async () => { await browser?.close(); });

async function open(t, {enabled = true, mode = "chat"} = {}) {
  const page = await browser.newPage();
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', route => { errors.push('unexpected network request'); return route.abort(); });
  t.after(async () => { await page.close(); assert.deepEqual(errors, []); });
  await page.setContent(`
    <div class="shell">
      <button id="before">Before footer</button>
      <footer class="sidebar-shell__footer"><div class="sidebar-footer-bar">
        <button class="theme-mode-toggle" aria-label="配色：浅色" disabled>Theme</button>
        <button aria-label="文档" ${enabled ? '' : 'disabled'}>Docs</button>
        <button class="laolao-memory-entry" ${enabled ? '' : 'disabled'}>Memory</button>
      </div></footer>
      <button id="after">After footer</button>
    </div>`);
  await page.addStyleTag({content: '.sidebar-shell__footer [data-laolao-footer-secondary="1"] { display: none; }'});
  await page.evaluate(currentMode => {
    document.documentElement.dataset.laolaoMode = currentMode;
    window.blockedOptions = 0;
    for (const type of ['click', 'auxclick', 'pointerdown']) document.addEventListener(type, event => {
      if (event.target.closest?.('.laolao-footer-overflow [role="menuitem"]')) {
        window.blockedOptions++;
        event.preventDefault(); event.stopImmediatePropagation();
      }
    }, true);
    for (const spec of ['.theme-mode-toggle', '[aria-label="文档"]', '.laolao-memory-entry']) {
      document.querySelector(spec).addEventListener('click', () => { throw new Error('fixture action invoked'); });
    }
  }, mode);
  await page.addScriptTag({content: shell});
  await page.locator(trigger).waitFor();
  return {
    page, opener: page.locator(trigger), dialog: page.locator(selector),
    press: key => page.keyboard.press(key),
    focusIs: s => page.evaluate(c => document.activeElement.matches(c), s),
    async verifyNoAction() { assert.equal(await page.evaluate(() => window.blockedOptions), 0); },
  };
}

test('footer menu keys focus enabled items, cycle and return to the trigger on Escape', async t => {
  const h = await open(t);
  await h.opener.press('Enter');
  const first = selector + ' [data-action="memory"]', last = selector + ' [data-action="docs"]';
  assert.equal(await h.opener.getAttribute('aria-expanded'), 'true');
  assert.ok(await h.focusIs(first));
  for (const [key, target] of [['ArrowDown', last], ['ArrowDown', first], ['End', last], ['Home', first], ['ArrowUp', last]]) {
    await h.press(key);
    assert.ok(await h.focusIs(target), key);
  }
  await h.press('Escape');
  assert.equal(await h.dialog.isVisible(), false);
  assert.equal(await h.opener.getAttribute('aria-expanded'), 'false');
  assert.ok(await h.focusIs(trigger));
  await h.verifyNoAction();
});

test('footer menu opens first with Down, last with Up, and does not trap Tab or Shift+Tab', async t => {
  const h = await open(t);
  await h.opener.press('ArrowDown');
  assert.ok(await h.focusIs(selector + ' [data-action="memory"]'));
  await h.press('Tab');
  assert.equal(await h.dialog.isVisible(), false);
  assert.ok(await h.focusIs('#after'));
  await h.opener.press('ArrowUp');
  assert.ok(await h.focusIs(selector + ' [data-action="docs"]'));
  await h.press('Shift+Tab');
  assert.equal(await h.dialog.isVisible(), false);
  assert.ok(await h.focusIs('#before'));
  await h.verifyNoAction();
});

test('Space opens the footer menu; composing and handled Escape are not intercepted', async t => {
  const h = await open(t);
  await h.opener.press('Space');
  const row = h.dialog.locator('[data-action="memory"]');
  assert.ok(await h.focusIs(selector + ' [data-action="memory"]'));
  for (const mode of ['composing', 'legacy', 'handled']) {
    assert.ok(await row.evaluate((el, kind) => {
      const e = new KeyboardEvent('keydown', {key: 'Escape', bubbles: true, cancelable: true, isComposing: kind === 'composing'});
      if (kind === 'legacy') Object.defineProperty(e, 'keyCode', {value: 229});
      if (kind === 'handled') e.preventDefault();
      el.dispatchEvent(e);
      return document.activeElement === el && e.defaultPrevented === (kind === 'handled');
    }, mode), mode);
  }
  await h.press('Escape');
  assert.equal(await h.dialog.isVisible(), false);
  await h.verifyNoAction();
});

test('pointer-opened menu preserves outside focus on Escape and pointer light-dismiss', async t => {
  const h = await open(t);
  await h.opener.click();
  assert.equal(await h.dialog.isVisible(), true);
  await h.page.locator('#after').focus();
  await h.press('Escape');
  assert.equal(await h.dialog.isVisible(), false);
  assert.ok(await h.focusIs('#after'));
  await h.opener.click();
  await h.page.locator('#before').click();
  assert.equal(await h.dialog.isVisible(), false);
  assert.ok(await h.focusIs('#before'));
  await h.page.locator('#after').focus();
  await h.opener.evaluate(el => el.click());
  assert.equal(await h.dialog.isVisible(), true);
  assert.ok(await h.focusIs('#after'), 'a scripted open does not move focus from an unrelated control');
  await h.press('Escape');
  assert.equal(await h.dialog.isVisible(), false);
  assert.ok(await h.focusIs('#after'));
  await h.verifyNoAction();
});

test('all-disabled footer menu has a keyboard close path, without focusing disabled items', async t => {
  const h = await open(t, {enabled: false});
  await h.opener.press('ArrowDown');
  assert.ok(await h.focusIs(selector));
  await h.press('Escape');
  assert.equal(await h.dialog.isVisible(), false);
  assert.ok(await h.focusIs(trigger));
  await h.verifyNoAction();
});

test('Escape still finds the footer trigger after the shell redraws it', async t => {
  const h = await open(t);
  await h.opener.press('Space');
  await h.opener.evaluate(el => {
    el.remove();
    window.dispatchEvent(new Event('popstate'));
  });
  await h.opener.waitFor();
  assert.equal(await h.opener.getAttribute('aria-expanded'), 'true');
  await h.press('Escape');
  assert.equal(await h.dialog.isVisible(), false);
  assert.ok(await h.focusIs(trigger));
  await h.verifyNoAction();
});


test('footer menu skips hidden and inert items, including when there is nowhere to move', async t => {
  const h = await open(t);
  await h.opener.click();
  const hidden = h.dialog.locator('[data-action="memory"]'), inert = h.dialog.locator('[data-action="docs"]');
  await hidden.evaluate(el => { el.hidden = true; });
  await inert.evaluate(el => { el.inert = true; });
  await h.opener.press('ArrowDown');
  assert.ok(await h.focusIs(selector));
  await inert.evaluate(el => { el.inert = false; });
  await h.press('Home');
  assert.ok(await h.focusIs(selector + ' [data-action="docs"]'));
  await h.press('ArrowDown');
  assert.ok(await h.focusIs(selector + ' [data-action="docs"]'));
  await h.press('Escape');
  assert.ok(await h.focusIs(trigger));
  await h.verifyNoAction();
});

test('Metre keeps its existing pointer, keyboard and Escape behavior', async t => {
  const h = await open(t, {mode: 'metre'});
  await h.opener.press('ArrowDown');
  assert.equal(await h.dialog.isVisible(), false);
  await h.opener.press('Enter');
  assert.equal(await h.dialog.isVisible(), true);
  assert.ok(await h.focusIs(trigger));
  await h.press('ArrowDown');
  assert.ok(await h.focusIs(trigger));
  await h.press('Tab');
  assert.ok(await h.focusIs('#after'));
  assert.equal(await h.dialog.isVisible(), true);
  await h.press('Escape');
  assert.equal(await h.dialog.isVisible(), false);
  assert.ok(await h.focusIs('#after'));
  await h.opener.click();
  assert.equal(await h.dialog.isVisible(), true);
  // Even a handled/legacy Escape should still follow the preexisting Metre path.
  await h.page.locator('#after').evaluate(el => {
    el.focus();
    const event = new KeyboardEvent('keydown', {key: 'Escape', bubbles: true, cancelable: true, isComposing: true});
    event.preventDefault();
    el.dispatchEvent(event);
  });
  assert.equal(await h.dialog.isVisible(), false);
  assert.ok(await h.focusIs('#after'));
  await h.verifyNoAction();
});
