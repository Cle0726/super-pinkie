import {fileURLToPath} from "node:url";
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {playwright} from '../tools/study-desk/harness.mjs';
import {bootControlUi} from './helpers/control-ui-native.mjs';

const KEY = 'agent:metre:main';
const NOW = Date.now();
const FULL = {
  sessionKey: KEY,
  background: [
    {id: 'bg-done', execId: 'e1', command: 'npm test', state: 'done', startedAt: NOW - 90_000, endedAt: NOW - 30_000, woke: true},
    {id: 'bg-run', execId: 'e2', command: 'npm run build -- --watch', state: 'running', startedAt: NOW - 65_000, endedAt: 0, woke: false},
  ],
  reasoning: {phase: 'idle', jobs: [{id: 'j1', label: '独立解答', model: 'qa/gpt-5', state: 'failed', summary: '超时', startedAt: NOW - 50_000, endedAt: NOW - 20_000, hasOutput: true}]},
  tier: {active: true, children: [{id: 'c1', roleLabel: '查资料', model: 'qa/sel', state: 'running', summary: '在翻文档', startedAt: NOW - 10_000, endedAt: 0, hasOutput: true}]},
  now: NOW,
};
const EMPTY = {sessionKey: KEY, background: [], reasoning: {phase: 'idle', jobs: []}, tier: {active: false, children: []}, now: NOW};

async function fixture(t, data) {
  const browser = await playwright().chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  await page.clock.setFixedTime(new Date(NOW));
  await page.route('http://pinkie.test/**', r => r.fulfill({contentType: 'text/html', body: '<!doctype html><html data-laolao-mode="metre"><body><nav></nav><section id="tasks"></section></body></html>'}));
  await page.goto('http://pinkie.test/');
  await page.evaluate(({data, key}) => {
    localStorage.setItem('laolao:active-mode', 'metre');
    const container = document.getElementById('tasks');
    let render;
    const wb = window.__pinkieWorkbench = {
      tabActions: new Map(), state: {key}, calls: [], data,
      renderTabs() {
        const button = wb.tabActions.get('tasks')?.();
        document.querySelector('nav').replaceChildren(...(button ? [button] : []));
      },
      async rpc(method, params) {
        wb.calls.push([method, params]);
        if (method === 'pinkie.work.detail') return {found: true, output: '结果全文', sessionKey: key};
        if (!wb.data) throw Error('还没连上网关');
        return wb.data;
      },
      async openPage(id, title, icon, draw) {
        wb.page = {id, title};
        render = draw;
        wb.refreshPage(id);
      },
      refreshPage(id) {
        if (!render || id !== 'tasks') return;
        container.replaceChildren();
        render(container);
      },
    };
  }, {data, key: KEY});
  await bootControlUi(page, () => window.Pinkie?.metreTasks);
  await page.addStyleTag({path: fileURLToPath(new URL("../ui/injections/laolao-metre-skin.css", import.meta.url))});
  return page;
}

test('内核后台任务按状态排序，只有协作和子任务可以展开结果，切换会话清空列表', async t => {
  const page = await fixture(t, FULL);
  await page.click('nav [aria-label="后台任务"]');
  const rows = page.locator('#tasks .pk-mtask__row');
  await rows.first().waitFor();
  assert.deepEqual(await page.evaluate(() => window.__pinkieWorkbench.page), {id: 'tasks', title: '后台任务'});
  assert.deepEqual(await page.evaluate(() => window.__pinkieWorkbench.calls), [['pinkie.work.status', {}]]);
  assert.deepEqual(await rows.evaluateAll(nodes => nodes.map(n => [n.dataset.state, n.dataset.kind, n.textContent.includes('看结果')])), [
    ['running', 'child', true], ['running', 'bg', false], ['failed', 'job', true], ['done', 'bg', false],
  ]);
  const texts = await rows.allTextContents();
  assert.match(texts[0], /在跑查资料 · sel已跑 0:10在翻文档/);
  assert.match(texts[1], /在跑后台命令已跑 1:05npm run build -- --watch/);
  assert.match(texts[2], /失败独立解答 · gpt-5用时 0:30超时/);
  assert.match(texts[3], /做完了后台命令用时 1:00npm test已接着做/);
  assert.match(await page.textContent('#tasks'), /共 4 项：2 个在跑、1 个失败、1 个做完了/);
  assert.equal(await page.textContent('nav .pk-mtask__count'), '2');
  await rows.nth(2).getByText('看结果').click();
  assert.match(await rows.nth(2).locator('.pk-mtask__detail').textContent(), /结果全文/);
  assert.deepEqual(await page.evaluate(() => window.__pinkieWorkbench.calls.at(-1)), ['pinkie.work.detail', {kind: 'job', id: 'j1'}]);
  const fold = rows.nth(2).getByText('收起结果');
  assert.equal(await fold.getAttribute('aria-expanded'), 'true');
  await fold.click();
  assert.equal(await page.locator('.pk-mtask__detail').count(), 0);
  await page.evaluate(() => {
    const wb = window.__pinkieWorkbench;
    wb.state.key = 'agent:metre:next';
    dispatchEvent(new CustomEvent('pinkie:session-selected'));
    wb.refreshPage('tasks');
  });
  assert.equal(await rows.count(), 0);
  assert.match(await page.textContent('#tasks'), /还没取到状态/);
});

test('后台任务区分断线、空列表和过期会话，项目模式不挂入口', async t => {
  const page = await fixture(t, null);
  await page.click('nav [aria-label="后台任务"]');
  assert.match(await page.textContent('#tasks'), /读不到后台任务：还没连上网关/);
  await page.evaluate(data => window.__pinkieWorkbench.data = data, EMPTY);
  await page.locator('#tasks').getByText('刷新', {exact: true}).click();
  assert.match(await page.textContent('#tasks'), /暂无任务/);
  assert.equal(await page.locator('.pk-mtask__list, .pk-mtask__count').count(), 0);
  await page.evaluate(data => window.__pinkieWorkbench.data = data, {...FULL, sessionKey: 'other'});
  await page.locator('#tasks').getByText('刷新', {exact: true}).click();
  assert.equal(await page.locator('.pk-mtask__row').count(), 0);
  assert.ok(await page.evaluate(() => {
    document.documentElement.dataset.laolaoMode = 'project';
    return window.__pinkieWorkbench.tabActions.get('tasks')() === null;
  }));
});

test('后台命令文字在日夜主题的三种背景上对比度均不低于 4.5', async t => {
  const page = await fixture(t, FULL);
  await page.click('nav [aria-label="后台任务"]');
  const cmd = page.locator('.pk-mtask__what--cmd').first();
  for (const night of [false, true]) {
    const ratios = await cmd.evaluate((node, night) => {
      document.documentElement.toggleAttribute('data-pinkie-night', night);
      const lum = color => {
        const [r, g, b] = color.match(/\d+/g).slice(0, 3).map(n => {
          const v = Number(n) / 255;
          return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
        });
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      };
      const ink = lum(getComputedStyle(node).color);
      const probe = document.createElement('div');
      node.append(probe);
      return ['hover', 'bg', 'surface'].map(name => {
        if (!getComputedStyle(node).getPropertyValue('--metre-' + name)) throw Error(name);
        probe.style.backgroundColor = 'var(--metre-' + name + ')';
        const bg = lum(getComputedStyle(probe).backgroundColor);
        return (Math.max(ink, bg) + 0.05) / (Math.min(ink, bg) + 0.05);
      });
    }, night);
    assert.ok(ratios.every(value => value >= 4.5), JSON.stringify({night, ratios}));
  }
});
