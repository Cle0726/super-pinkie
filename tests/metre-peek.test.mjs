import {launchRealBrowser} from './visual/lib/real-harness.mjs';
import {bootControlUi} from './helpers/control-ui-native.mjs';
import {playwright} from '../tools/study-desk/harness.mjs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const NOW = Date.now();
const ROWS = [
  {key: 'agent:metre:a', label: '修登录页按钮', lastMessagePreview: '按钮已经改成蓝色，\n   测试 12 个全过。', model: 'mm/MiniMax-M2', updatedAt: NOW - 3 * 60_000 - 5_000},
  {key: 'agent:metre:b', label: '空会话', lastMessagePreview: null, updatedAt: NOW - 30 * 3_600_000},
  {key: 'agent:metre:c', label: '长回答', lastMessagePreview: '长'.repeat(300), model: 'glm-4.6', updatedAt: NOW},
  {key: 'agent:metre:d', label: '在跑的会话', lastMessagePreview: '正在跑测试', model: 'mm/MiniMax-M2', status: 'running', updatedAt: NOW},
];

test('Metre 会话列表与内核悬停卡片共用行数据，重画后仍能键盘操作', async t => {
  const browser = await launchRealBrowser(process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium', playwright());
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  await page.clock.setFixedTime(new Date(NOW));
  await page.route('http://pinkie.test/**', route => route.fulfill({contentType: 'text/html', body:
    '<!doctype html><html data-laolao-mode="metre"><body><aside class="sidebar" style="position:fixed;left:0;top:0;width:238px;height:600px"><div class="laolao-managed-groups"></div></aside></body></html>'}));
  await page.goto('http://pinkie.test/');
  await page.evaluate(() => localStorage.setItem('laolao:active-mode', 'metre'));
  await bootControlUi(page, () => window.Pinkie?.metrePeek && typeof window.PinkieMetreList?.decorate === 'function');
  await page.addStyleTag({path: path.join(root, 'ui/injections/laolao-metre-skin.css')});
  const draw = () => page.evaluate(rows => {
    const groups = document.querySelector('.laolao-managed-groups');
    groups.innerHTML = rows.map(s => `<div class="sidebar-recent-session session-row-host" data-session-key="${s.key}"><a href="#" class="sidebar-recent-session__link"><span class="sidebar-recent-session__name">${s.label}</span></a></div>`).join('');
    window.PinkieMetreList.decorate(groups, rows, {state: {pins: []}});
  }, ROWS);
  await draw();
  const links = page.locator('.sidebar-recent-session__link');
  const card = page.locator('.pk-mpeek');
  assert.equal(await page.evaluate(() => window.Pinkie.metrePeek.DELAY), 450);
  await links.first().hover();
  await card.waitFor();
  assert.equal(await links.first().getAttribute('aria-describedby'), await card.getAttribute('id'));
  assert.match(await card.textContent(), /修登录页按钮.*按钮已经改成蓝色， 测试 12 个全过。.*MiniMax-M2.*3 分钟前/);
  assert.equal(await card.evaluate(n => getComputedStyle(n).pointerEvents), 'none');
  assert.equal(await card.evaluate(n => n.matches('[role=tooltip],.tooltip,.laolao-tooltip')), false);
  await draw();
  await card.waitFor();
  assert.equal(await links.first().getAttribute('aria-describedby'), await card.getAttribute('id'));
  await links.nth(1).hover();
  await card.locator('.is-empty').waitFor();
  assert.match(await card.textContent(), /还没有消息/);
  assert.equal(await card.locator('.pk-mpeek__model').count(), 0);
  await links.nth(2).hover();
  await card.getByText('长'.repeat(159) + '…', {exact: true}).waitFor();
  await page.mouse.move(900, 650);
  await card.waitFor({state: 'hidden'});
  await links.first().focus();
  await page.keyboard.press('Tab');
  await card.waitFor();
  await page.keyboard.press('Escape');
  await card.waitFor({state: 'hidden'});
  assert.equal(await links.nth(1).getAttribute('aria-describedby'), null);
});
