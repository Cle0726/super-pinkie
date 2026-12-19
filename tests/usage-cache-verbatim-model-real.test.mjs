import assert from 'node:assert/strict';
import test from 'node:test';
import {
  installRealControlUi, launchRealBrowser, openRealScenePage, startRealUiServer,
} from './visual/lib/real-harness.mjs';

test('usage preset translations leave gateway model and provider IDs unchanged', async (t) => {
  const installed = installRealControlUi();
  t.after(() => installed.cleanup());
  const server = await startRealUiServer({...installed, ports: [0]});
  t.after(() => server.close());
  const browser = await launchRealBrowser();
  t.after(() => browser.close());

  for (const width of [390, 820]) for (const theme of ['day', 'night']) {
    await t.test(`${width}px / ${theme}`, async () => {
      const {context, page} = await openRealScenePage(browser, server.origin, 'sidebar-expanded', theme);
      try {
        await page.setViewportSize({width, height: 900});
        await page.evaluate(() => {
          const shell = document.querySelector('openclaw-app-shell');
          const nav = [shell, shell?.context].find(o => typeof o?.navigate === 'function');
          nav.navigate('usage');
        });
        const usage = page.locator('openclaw-usage-page');
        await page.waitForFunction(() => document.querySelector('openclaw-usage-page')?.connected);
        await usage.evaluate(el => {
          // Exercise the installed route, filtering and rendering; only the read response is synthetic.
          const request = el.client.request.bind(el.client);
          el.client.request = (method, params) => {
            if (method !== 'sessions.usage') return request(method, params);
            const totals = {input: 20, output: 0, cacheRead: 70, cacheWrite: 10, totalTokens: 100, totalCost: 0,
              inputCost: 0, outputCost: 0, cacheReadCost: 0, cacheWriteCost: 0, missingCostEntries: 0};
            const messages = {total: 2, user: 1, assistant: 1, errors: 0, toolCalls: 0, toolResults: 0};
            const model = {provider: 'archive-90d', model: 'plan-1y', count: 1, totals};
            const session = {key: 'agent:main:usage-fixture', updatedAt: Date.now(), model: model.model,
              modelProvider: model.provider, usage: {...totals, durationMs: 60000, messageCounts: messages, modelUsage: [model]}};
            const payload = {sessions: [session], totals, aggregates: {messages,
              tools: {totalCalls: 0, uniqueTools: 0, tools: []}, daily: [], byAgent: [], byChannel: [],
              byModel: [model], byProvider: [{provider: model.provider, count: 1, totals}],
            }};
            return Promise.resolve(payload);
          };
        });
        await usage.getByRole('button', {name: '90 天', exact: true}).click();
        const cache = page.locator('openclaw-usage-page .pk-cache__row');
        await cache.waitFor({state: 'visible'});
        assert.equal(await cache.locator('.pk-cache__rate').innerText(), '70.0%');
        const presets = await page.locator('.usage-presets button').allTextContents();
        assert.ok(presets.some(s => s.trim() === '90 天'));
        assert.ok(presets.some(s => s.trim() === '1 年'));
        assert.match(await usage.locator('.content-header .page-sub').textContent(), /接口用量和费用/);
        assert.match(await usage.locator('.usage-summary-card--throughput .usage-summary-value').innerText(), /词元\/分钟/);
        assert.equal(await cache.locator('.pk-cache__model').innerText(), 'archive-90d / plan-1y');
      } finally {
        await context.close();
      }
    });
  }
});
