import './visual/lib/empty-upstream-env.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {launchRealBrowser} from './visual/lib/real-harness.mjs';
import {mountControlStyles} from './helpers/control-ui-native.mjs';
import {controlStyles} from '../tools/study-desk/control-assets.mjs';

const injection = name => fileURLToPath(new URL(`../ui/injections/${name}`, import.meta.url));

test('并排答：上一轮迟到的历史不会覆盖本轮答案', async t => {
  const css = await controlStyles('.pinkie-sbs__text');
  const browser = await launchRealBrowser();
  t.after(() => browser.close());
  for (const width of [390, 820]) for (const theme of ['day', 'night']) {
    await t.test(width + 'px ' + theme, async () => {
      const context = await browser.newContext({viewport: {width, height: 820}, colorScheme: theme === 'night' ? 'dark' : 'light'});
      try {
        const url = 'https://side-by-side-fixture.invalid/?session=agent%3Amain%3Acomparison';
        const page = await context.newPage();
        await page.route('**/*', route => route.request().isNavigationRequest() && route.request().url() === url
          ? route.fulfill({contentType: 'text/html', body: '<!doctype html>'})
          : route.abort());
        await page.goto(url);
        await page.setContent(`<!doctype html><html data-laolao-mode="chat" data-theme-mode="${theme === 'night' ? 'dark' : 'light'}"><body>
          <openclaw-chat-pane active><div class="chat-thread-inner"></div></openclaw-chat-pane>
        </body></html>`);
        await mountControlStyles(page, css);
        await page.evaluate(async () => {
          const parent = new URL(location.href).searchParams.get('session');
          const sidebar = window.__laolaoSidebar = {};
          const data = window.roundTest = {round:'first', parent, release:null};
          const keyFor = (round, side) => `agent:main:internal-session-effects:pinkie-side-00000000-0000-0000-0000-00000000000${round === 'first' ? 1 : 2}-${side}`;
          const response = text => ({messages:[{role:'assistant', content:text}]});
          sidebar.gwRequest = (method, params) => {
            if (method === 'pinkie.chat.sideBySide.status' && params.key === parent) {
              const {round} = data;
              return Promise.resolve({id:round, active:true, phase:'choosing', sides:Object.fromEntries(['left','right'].map(side => [
                side, {key:keyFor(round, side), model:`p/${side}`, status:'final'},
              ]))});
            }
            if (method === 'chat.history') {
              if (params.sessionKey === keyFor('first','left')) return new Promise(resolve => {
                data.release = () => resolve(response('旧左栏迟到'));
              });
              if (params.sessionKey === keyFor('first','right')) return Promise.resolve(response('旧右栏'));
              if (params.sessionKey === keyFor('second','left')) return Promise.resolve(response('本轮左栏'));
              if (params.sessionKey === keyFor('second','right')) return Promise.resolve(response('本轮右栏'));
            }
            throw new Error('Unexpected fixture RPC: ' + method);
          };
        });
        // The production injection initially polls the selected session.
        await page.addScriptTag({path: injection('laolao-side-by-side.js')});
        const panel = page.getByRole('region', {name:'并排答'});
        const left = panel.locator('.pinkie-sbs__text[data-side="left"]');
        const right = panel.locator('.pinkie-sbs__text[data-side="right"]');
        await right.filter({hasText:'旧右栏'}).waitFor({state:'visible', timeout:10000});
        await page.evaluate(async () => {
          const {parent} = window.roundTest;
          window.roundTest.round = 'second';
          await window.Pinkie.sideBySide.refresh(parent);
        });
        await left.filter({hasText:'本轮左栏'}).waitFor({state:'visible', timeout:10000});
        await right.filter({hasText:'本轮右栏'}).waitFor({state:'visible', timeout:10000});
        await page.evaluate(async () => {
          window.roundTest.release();
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        });
        assert.equal(await left.innerText(), '本轮左栏');
        assert.equal(await right.innerText(), '本轮右栏');
      } finally { await context.close(); }
    });
  }
});
