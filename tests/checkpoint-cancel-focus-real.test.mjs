import './visual/lib/empty-upstream-env.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  assertRealPageLoaded, installRealControlUi, launchRealBrowser, openRealScenePage, startRealUiServer,
} from './visual/lib/real-harness.mjs';

test('关闭回退预览把键盘焦点还给打开该轮预览的按钮', {timeout: 100_000}, async t => {
  const installed = installRealControlUi();
  let server, browser;
  try {
    server = await startRealUiServer({controlUiDir: installed.controlUiDir, runDir: installed.runDir, ports: [0]});
    assert.notEqual(server.port, 18789);
    browser = await launchRealBrowser();
    for (const [width, theme] of [[820, 'night'], [1280, 'day']]) {
      await t.test(width + ' ' + theme, async () => {
        const isolated = {
          async newContext(options) {
            const context = await browser.newContext({...options, viewport: {width, height: 760}});
            await context.route('**/*', route => new URL(route.request().url()).origin === server.origin
              ? route.continue() : route.abort());
            await context.routeWebSocket('**/*', socket => socket.close());
            return context;
          },
        };
        const {context, page, pageErrors} = await openRealScenePage(isolated, server.origin, 'long-conversation', theme, {
          initScript: () => {
            const time = Date.now() - 300_000;
            const messages = ['第一轮提问', '第一轮合成回答', '第二轮提问', '第二轮合成回答'].map((text, index) => ({
              role: index % 2 ? 'assistant' : 'user', content: [{type: 'text', text}], stopReason: 'stop',
              timestamp: time + index * 60_000, __openclaw: {id: 'synthetic-entry-' + index},
            }));
            Object.defineProperty(window, '__fakeSeedHistory', {configurable: true, get: () => messages, set() {}});
            const calls = [];
            window.checkpointFixtureCalls = calls;
            let Socket = window.WebSocket;
            Object.defineProperty(window, 'WebSocket', {
              configurable: true,
              get: () => Socket,
              set(FakeSocket) {
                Socket = FakeSocket;
                if (typeof FakeSocket?.prototype?._raw !== 'function') return;
                const send = FakeSocket.prototype.send;
                FakeSocket.prototype.send = function (data) {
                  const frame = JSON.parse(data);
                  if (frame.type !== 'req' || !frame.method.startsWith('pinkie.checkpoint.')) return send.call(this, data);
                  calls.push(frame.method);
                  const turns = [1, 2].map(turn => ({
                    turn, userEntryId: 'synthetic-entry-' + (turn * 2 - 2), assistantEntryIds: ['synthetic-entry-' + (turn * 2 - 1)],
                  }));
                  const payload = frame.method === 'pinkie.checkpoint.list' ? {ok: true, turns}
                    : frame.method === 'pinkie.checkpoint.preview' ? {ok: true, turn: 2, restore: [{path: 'synthetic.txt', action: 'modify'}]}
                      : {ok: false, error: '隔离用例禁止执行回退'};
                  queueMicrotask(() => this._raw({type: 'res', id: frame.id, ok: true, payload}));
                };
              },
            });
          },
        });
        try {
          page.setDefaultTimeout(12_000);
          await assertRealPageLoaded(page);
          const entry = page.locator('.pinkie-ckpt[data-turn="2"]').getByRole('button', {name: '回到这一轮之前'});
          const dialog = page.getByRole('alertdialog', {name: '回到第 2 轮之前'});
          const cancel = dialog.getByRole('button', {name: '算了'});
          const active = locator => locator.evaluate(el => document.activeElement === el);
          const open = async () => {
            await entry.focus();
            await page.keyboard.press('Enter');
            await dialog.waitFor();
            assert.equal(await active(cancel), true);
          };
          await open();
          await page.keyboard.press('Escape');
          await dialog.waitFor({state: 'detached'});
          const escaped = await active(entry);

          await open();
          await cancel.click();
          await dialog.waitFor({state: 'detached'});
          const cancelled = await active(entry);
          const calls = await page.evaluate(() => window.checkpointFixtureCalls);
          assert.equal(calls.filter(method => method === 'pinkie.checkpoint.preview').length, 2);
          assert.ok(calls.every(method => method === 'pinkie.checkpoint.list' || method === 'pinkie.checkpoint.preview'));
          assert.deepEqual(pageErrors, []);
          assert.deepEqual({escaped, cancelled}, {escaped: true, cancelled: true});
        } finally { await context.close(); }
      });
    }
  } finally {
    try { await browser?.close(); }
    finally { try { await server?.close(); } finally { installed.cleanup(); } }
  }
});
