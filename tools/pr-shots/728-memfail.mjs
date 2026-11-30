#!/usr/bin/env node
// #728：CI 真页面截图；隔离模拟记忆 RPC，不连接用户网关。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';
import * as H from '../../tests/visual/lib/real-harness.mjs';

const args = process.argv.slice(2), at = args.indexOf('--out');
const out = path.resolve(at >= 0 && args[at + 1] ? args[at + 1] : process.env.PINKIE_SHOTS_OUT || 'shots');
fs.mkdirSync(out, {recursive: true});
const repoRoot = fileURLToPath(new URL('../../', import.meta.url));
const initScript = () => {
  let items = [
    {id: 'a', category: 'commands', categoryName: '命令', text: '运行项目测试：node --test tests/metre-board.test.mjs', pinned: false, updatedAt: 2},
    {id: 'b', category: 'conventions', categoryName: '规矩', text: '修改界面前先检查区域负责表', pinned: true, updatedAt: 1},
  ];
  window.memfailFixture = {fail: true};
  const answers = {
    'pinkie.metre.memory': (p) => {
      if (p.action === 'stats') return {ok: true, folder: '/demo/project', name: '示例项目', count: items.length, known: 2, byCategory: {commands: 1, conventions: 1}};
      if (p.action === 'list' || p.action === 'search') return {ok: true, items: items.filter((item) => p.action !== 'search' || item.text.includes(p.query))};
      if (window.memfailFixture.fail) return {ok: false, error: '模拟保存失败'};
      if (p.action === 'delete') items = items.filter((item) => item.id !== p.id);
      else items = items.map((item) => item.id !== p.id ? item : {...item, ...(p.action === 'pin' ? {pinned: p.pinned} : {text: p.text})});
      return {ok: true};
    },
    'pinkie.fs.stat': () => ({stats: []}),
  };
  const patch = (Cls) => {
    if (!Cls?.prototype || Cls.prototype.memfailShots) return;
    const orig = Cls.prototype.send;
    Cls.prototype.send = function (data) {
      let f; try { f = JSON.parse(data); } catch {}
      if (f?.type === 'req' && Object.hasOwn(answers, f.method)) {
        Promise.resolve().then(() => this._raw?.({type: 'res', id: f.id, ok: true, payload: answers[f.method](f.params || {})}));
        return;
      }
      return orig.call(this, data);
    };
    Cls.prototype.memfailShots = true;
  };
  let current = window.WebSocket;
  Object.defineProperty(window, 'WebSocket', {configurable: true, get: () => current, set: (value) => { patch(value); current = value; }});
};

const installed = H.installRealControlUi({repoRoot});
const server = await H.startRealUiServer({controlUiDir: installed.controlUiDir, repoRoot, runDir: installed.runDir});
const engine = String(H.resolveRealEngine() || 'chromium');
const browser = await H.launchRealBrowser(engine);
const lines = [], report = [];

async function cell(theme, width, height) {
  const {context, page, pageErrors} = await H.openRealScenePage(browser, server.origin, 'metre-board', theme, {initScript});
  const side = page.locator('.pk-mb-memory__side');
  const row = (text) => side.locator('li').filter({hasText: text});
  const take = async (state) => {
    await page.locator('[data-metre-slot="memory"]').scrollIntoViewIfNeeded();
    await page.waitForTimeout(200);
    const name = `728-${state}-${theme}-${width}`, file = `${name}.png`;
    const buf = await page.screenshot({path: path.join(out, file), animations: 'disabled', caret: 'hide'});
    lines.push({name, file, os: process.platform, browser: engine, width, height, bytes: buf.length, sha256: crypto.createHash('sha256').update(buf).digest('hex')});
  };
  const alert = async (text) => { await side.locator('[role="alert"]').filter({hasText: text}).waitFor({state: 'visible'}); };
  try {
    await page.setViewportSize({width, height});
    await row('运行项目测试').waitFor({state: 'visible', timeout: 15_000});
    await take('normal');
    await row('运行项目测试').getByRole('button', {name: '钉住', exact: true}).click();
    await alert('没钉住，再试一次'); await take('pin-failed');
    await row('修改界面前').getByRole('button', {name: '取消钉住'}).click();
    await alert('没取消钉住，再试一次'); await take('unpin-failed');
    await row('运行项目测试').getByRole('button', {name: '编辑'}).click();
    await row('命令').locator('input').fill('修改后的项目测试命令');
    await row('命令').locator('input').press('Enter');
    await alert('没保存，再试一次'); await row('运行项目测试').waitFor(); await take('edit-failed');
    await row('运行项目测试').getByRole('button', {name: '删除', exact: true}).click();
    await row('运行项目测试').getByRole('button', {name: '确定删除'}).waitFor(); await take('delete-confirm');
    await row('运行项目测试').getByRole('button', {name: '确定删除'}).click();
    await alert('没删除，再试一次'); await row('运行项目测试').getByRole('button', {name: '删除', exact: true}).waitFor(); await take('delete-failed');
    await page.evaluate(() => { window.memfailFixture.fail = false; });
    await row('运行项目测试').getByRole('button', {name: '钉住', exact: true}).click();
    await row('运行项目测试').getByRole('button', {name: '取消钉住'}).waitFor();
    if (await side.locator('[role="alert"]').count()) throw new Error('成功重试后仍有错误提示');
    await take('retry-success');
    await side.getByRole('searchbox', {name: '搜索项目记忆'}).fill('没有这条记忆');
    await side.getByRole('searchbox', {name: '搜索项目记忆'}).press('Enter');
    await side.getByText('没搜到。').waitFor(); await take('empty-search');
    if (pageErrors.length) throw new Error(`页面错误：${JSON.stringify(pageErrors)}`);
    report.push({theme, width, pageErrors, states: 8});
  } finally { await context.close(); }
}

try {
  for (const theme of ['day', 'night']) for (const [width, height] of [[1440, 900], [820, 1180]]) await cell(theme, width, height);
} finally {
  fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2));
  fs.writeFileSync(path.join(out, 'shots.jsonl'), lines.map((line) => JSON.stringify(line) + '\n').join(''));
  await browser.close(); await server.close(); installed.cleanup();
}
console.log(`pr-shots: ${lines.length} 张 → ${out}`);
