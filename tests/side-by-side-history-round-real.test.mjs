import './visual/lib/empty-upstream-env.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {assertRealPageLoaded, installRealControlUi, launchRealBrowser, openRealScenePage, startRealUiServer} from './visual/lib/real-harness.mjs';

test('并排答：上一轮迟到的历史不会覆盖本轮答案', async t => {
  const installed = installRealControlUi();
  let browser, server;
  t.after(async () => {
    try { await browser?.close(); }
    finally { try { await server?.close(); } finally { installed.cleanup(); } }
  });
  server = await startRealUiServer({controlUiDir: installed.controlUiDir, runDir: installed.runDir, ports: [0]});
  browser = await launchRealBrowser();
  for (const width of [390, 820]) for (const theme of ['day', 'night']) {
    await t.test(width + 'px ' + theme, async () => {
      const {context, page} = await openRealScenePage(browser, server.origin, 'home-chat', theme);
      try {
        await assertRealPageLoaded(page);
        await page.setViewportSize({width, height: 820});
        await page.locator('.laolao-startup-home__item').first().click({timeout:10000});
        await page.evaluate(async () => {
          const parent = new URL(location.href).searchParams.get('session');
          const sidebar = window.__laolaoSidebar, request = sidebar.gwRequest.bind(sidebar);
          const data = window.roundTest = {round:'first', parent, release:null};
          const keyFor = (round, side) => `agent:main:internal-session-effects:pinkie-side-00000000-0000-0000-0000-00000000000${round === 'first' ? 1 : 2}-${side}`;
          const response = text => ({messages:[{role:'assistant', content:text}]});
          sidebar.gwRequest = (method, params, ...args) => {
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
            return request(method, params, ...args);
          };
          await window.Pinkie.sideBySide.refresh(parent);
        });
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
