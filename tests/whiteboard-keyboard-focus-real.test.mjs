// Start the actual board through its entry. Only stored items / sync are synthetic.
import assert from 'node:assert/strict';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {mountControlStyles} from './helpers/control-ui-native.mjs';
import {launchRealBrowser} from './visual/lib/real-harness.mjs';

const whiteboard = fileURLToPath(new URL('../ui/injections/laolao-whiteboard.js', import.meta.url));

test('whiteboard editing shortcuts leave IME candidate confirmation and cancellation alone', async () => {
  const browser = await launchRealBrowser(process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium');
  try {
    for (const width of [390, 820]) for (const night of [false, true]) {
      const page = await browser.newPage({viewport: {width, height: 840}, colorScheme: night ? 'dark' : 'light'});
      try {
        await page.route('**/*', route => route.fulfill({contentType: 'text/html', body: '<!doctype html><body></body>'}));
        await page.goto('http://127.0.0.1:30176/chat?session=agent:thinking:ime');
        await page.evaluate(dark => {
          document.documentElement.toggleAttribute('data-pinkie-night', dark);
          window.__laolaoSidebar = {gwRequest: async () => ({ok: true, items: [], applied: []})};
        }, night);
        await mountControlStyles(page);
        await page.addScriptTag({path: whiteboard});
        await page.locator('.pk-whiteboard-entry').focus();
        await page.keyboard.press('Enter');
        const canvas = page.locator('.pk-whiteboard__svg'), editor = page.locator('.pk-whiteboard__edit');
        for (const tool of ['box', 'note']) {
          await page.locator('.pk-whiteboard__tools [data-tool="' + tool + '"]').click();
          await canvas.click({position: {x: 55, y: 75}});
          await editor.fill('未完成');
          // DOM keyboard events exercise the IME flags on Chromium and WebKit alike.
          for (const init of [{key: 'Enter', isComposing: true, ctrlKey: tool === 'note'},
            {key: 'Escape', isComposing: true}, {key: 'Escape', keyCode: 229}]) {
            const state = await editor.evaluate((el, options) => {
              const event = new KeyboardEvent('keydown', {...options, bubbles: true, cancelable: true});
              el.dispatchEvent(event);
              return {prevented: event.defaultPrevented, open: !el.hidden, focused: el === document.activeElement, value: el.value};
            }, init);
            assert.deepEqual(state, {prevented: false, open: true, focused: true, value: '未完成'},
              JSON.stringify({width, night, tool, init}));
          }
          // A later ordinary keystroke must still commit the title or cancel the note.
          await page.keyboard.press(tool === 'box' ? 'Enter' : 'Escape');
          await editor.waitFor({state: 'hidden'});
          assert.equal(await page.locator('.pk-whiteboard').evaluate(el => el === document.activeElement), true);
          if (tool === 'box') assert.match(await canvas.textContent(), /未完成/);
        }
      } finally {await page.close();}
    }
  } finally {await browser.close();}
});
