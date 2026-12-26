import assert from 'node:assert/strict';
import test from 'node:test';
import {playwright} from '../tools/study-desk/harness.mjs';
import {bootNativeMetreEngine,metreEngineCss} from './helpers/native-metre-engine.mjs';
import {launchRealBrowser} from './visual/lib/real-harness.mjs';

const css = await metreEngineCss();

test('Metre engine repaints equal-length replies and changed counts, not unchanged rows', {timeout: 40_000}, async t => {
  const engine = process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium';
  const browser = await launchRealBrowser(engine,playwright());
  t.after(() => browser.close());
  const page = await browser.newPage({reducedMotion: 'reduce'});
  const origin = 'http://127.0.0.1:30219';
  await page.route('**/*', route => route.request().url().startsWith(origin + '/chat?')
    ? route.fulfill({contentType: 'text/html; charset=utf-8', body: `<!doctype html><html data-laolao-mode="metre"><style>${css}</style><body><div class="chat-main"></div></body></html>`})
    : route.abort());
  await page.goto(origin + '/chat?session=agent%3Ametre%3Arepaint');
  await page.evaluate(() => {
    window.__laolaoSidebar = {gwRequest: async (method, params) => {
      if (method === 'pinkie.engines.catalog') return {enabled: true, running: true, engines: []};
      if (method !== 'pinkie.engines.session') return {};
      const n = Number(document.body.dataset.revision || 0);
      return {
        sessionKey: params.sessionKey, pref: {engine: 'codex', model: 'demo', threadId: 'demo'},
        summary: {status: 'done', thread: {title: 'tick-' + n}, changes: [], items: [
          {id: 'r', kind: 'reply', status: 'completed', text: n ? '进度二' : '进度一'},
          {id: 's', kind: 'search', text: '查询', count: n ? 2 : 1},
          {id: 'n', kind: 'note', text: '保留这一行'},
        ]},
      };
    }};
  });
  await bootNativeMetreEngine(page);
  const painted = n => page.waitForFunction(i => document.documentElement.dataset.pkEngineTitle === 'tick-' + i, n);
  const refresh = async n => {
    await page.evaluate(i => {
      document.body.dataset.revision = String(i);
      document.dispatchEvent(new Event('visibilitychange'));
    }, n);
    await painted(n);
  };
  await painted(0);
  const rows = page.locator('.pk-eng-feed > .pk-eng-row');
  const read = () => rows.allTextContents();
  assert.deepEqual(await read(), ['进度一', '找查询1 条', '保留这一行']);
  const fixed = await rows.last().elementHandle();
  await page.locator('.pk-eng-stage textarea').focus();
  await refresh(1);
  assert.deepEqual(await read(), ['进度二', '找查询2 条', '保留这一行']);
  assert.ok(await fixed.evaluate(el => el.isConnected));
  assert.equal(await page.locator('.pk-eng-stage textarea').evaluate(el => el === document.activeElement), true);
  assert.doesNotMatch(await rows.first().getAttribute('data-sig') || '', /进度/);
  const reply = await rows.first().elementHandle();
  await refresh(2);
  assert.ok(await reply.evaluate(el => el.isConnected), 'identical replies keep their original DOM node');
});
