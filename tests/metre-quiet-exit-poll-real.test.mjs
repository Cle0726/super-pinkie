import assert from 'node:assert/strict';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {playwright} from '../tools/study-desk/harness.mjs';

const injection = (name) => fileURLToPath(new URL(`../ui/injections/laolao-${name}.js`, import.meta.url));

test('离开深度空闲的 Metre 后，工作区入口按正常节拍恢复', async t => {
  const browser = await playwright().chromium.launch({headless: true});
  t.after(() => browser.close());

  for (const {width, mode} of [
    {width:390, mode:'exit'}, {width:820, mode:'exit'},
    {width:390, mode:'pointer'}, {width:820, mode:'active'},
  ]) {
    await t.test(`${width}px / ${mode}`, async () => {
      const context = await browser.newContext({viewport: {width, height:720}});
      try {
        const page = await context.newPage();
        await page.route('**/*', route => route.abort());
        await page.setContent('<main class="chat-workbench"><aside class="chat-workspace-rail chat-workspace-rail--collapsed"></aside></main>');
        await page.evaluate(() => {
          document.documentElement.dataset.laolaoMode = 'metre';
          window.WebSocket = undefined; // Do not construct or proxy a real gateway connection.
        });
        await page.clock.install({time:new Date('2026-12-20T00:00:00Z')});
        await page.clock.pauseAt(new Date('2026-12-20T00:00:01Z'));
        // The production link viewer mounts the real rail entry on its 1.5 s poll.
        // Only render the host rail, never activate the launcher or a native bridge.
        await page.addScriptTag({path:injection('quiet')});
        await page.addScriptTag({path:injection('link-viewer')});
        const rail = page.locator('.chat-workspace-rail');
        const entry = rail.getByRole('button', {name:'打开浏览器', exact:true});
        assert.equal(await entry.isVisible(), true);

        await page.clock.runFor(mode === 'active' ? 500 : 68_000);
        await rail.evaluate(old => {
          // The router/Lit owns the rail and replaces it when changing session.
          old.replaceWith(old.cloneNode(false));
        });
        assert.equal(await entry.count(), 0);
        if (mode !== 'active') {
          await page.clock.runFor(1500);
          assert.equal(await entry.count(), 0, 'the poll must stay throttled before a wake or exit');
        }
        if (mode === 'pointer') {
          await page.mouse.move(8, 8);
          await page.clock.runFor(50);
          assert.equal(await entry.isVisible(), true, 'pointer input still wakes Metre');
          assert.equal(await page.locator('html').getAttribute('data-pinkie-quiet'), '');
        } else {
          await page.evaluate(() => {
            document.documentElement.dataset.laolaoMode = 'chat';
            window.dispatchEvent(new CustomEvent('laolao:modechange', {detail:{mode:'chat'}}));
          });
          await page.clock.runFor(50);
          assert.equal(await page.locator('html').getAttribute('data-pinkie-quiet'), null);
          if (mode === 'active') {
            assert.equal(await entry.count(), 0, 'do not run an already normally scheduled poll early');
            await page.clock.runFor(1000);
          }
          assert.equal(await entry.isVisible(), true, 'the restored rail must not wait for the old idle deadline');
        }
        assert.equal(await entry.count(), 1);
      } finally {
        await context.close();
      }
    });
  }
});
