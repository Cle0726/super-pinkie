#!/usr/bin/env node
// #727 暂存 + #739 单排底栏合体核对：CI 上跑真页面，不连接正式网关。
// Metre 日 / 夜 × 1440 / 820，暂存 20 条，分别拍「收起」「菜单展开」，并断言：
// 暂存键与计数在输入框里；菜单不压底栏、不溢出视口；底栏仍是一排。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';
import * as H from '../../tests/visual/lib/real-harness.mjs';

const args = process.argv.slice(2), at = args.indexOf('--out');
const out = path.resolve(at >= 0 && args[at + 1] ? args[at + 1] : process.env.PINKIE_SHOTS_OUT || 'shots');
fs.mkdirSync(out, {recursive: true});
const repoRoot = fileURLToPath(new URL('../../', import.meta.url));
const installed = H.installRealControlUi({repoRoot});
const server = await H.startRealUiServer({controlUiDir: installed.controlUiDir, repoRoot, runDir: installed.runDir});
const browser = await H.launchRealBrowser(String(H.resolveRealEngine() || 'chromium'));
const lines = [], report = [], errors = [];

function check(ok, detail) { if (!ok) throw new Error(detail); }

async function measure(page) {
  return page.evaluate(() => {
    const rect = n => { if (!n) return null; const r = n.getBoundingClientRect(); return {x: r.x, y: r.y, width: r.width, height: r.height, right: r.right, bottom: r.bottom}; };
    const box = document.querySelector('.pk-stash'), combo = document.querySelector('.agent-chat__composer-combobox');
    const menu = document.querySelector('.pk-stash-menu'), count = document.querySelector('.pk-stash__count');
    const bar = document.querySelector('.agent-chat__composer-controls');
    const items = [...(bar?.children || [])].map(n => ({className: String(n.className), text: n.textContent.trim().slice(0, 20), r: rect(n)}))
      .filter(n => n.r.width > 0 && n.r.height > 0);
    return {vw: document.documentElement.clientWidth, vh: document.documentElement.clientHeight,
      scrollW: document.documentElement.scrollWidth,
      inCombo: box?.parentElement === combo, boxRect: rect(box), comboRect: rect(combo), barRect: rect(bar), items,
      menu: rect(menu), count: count && !count.hidden ? count.textContent : null,
      rows: menu?.querySelectorAll('.pk-stash-menu__row').length || 0, detail: document.querySelector('.pk-perm-chip--stat')?.textContent.trim() || null,
      menuScroll: menu ? menu.scrollHeight > menu.clientHeight : null};
  });
}
const overlap = (a, b) => Math.max(0, Math.min(a.right, b.right) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.y, b.y));

async function shot(page, state, theme, width) {
  const m = await measure(page);
  const name = `727-739-${state}-${theme}-${width}`, file = `${name}.png`;
  const buf = await page.screenshot({path: path.join(out, file), animations: 'disabled', caret: 'hide'});
  lines.push({name, file, os: process.platform, width: buf.readUInt32BE(16), height: buf.readUInt32BE(20), bytes: buf.length,
    sha256: crypto.createHash('sha256').update(buf).digest('hex')});
  report.push({state, theme, width, ...m});
  return m;
}

async function cell(theme, width, height) {
  const {context, page, pageErrors} = await H.openRealScenePage(browser, server.origin, 'metre-board', theme);
  try {
    await page.setViewportSize({width, height});
    await page.evaluate(() => window.__pinkieMetreBoard?.close?.());
    await page.waitForSelector('.pk-stash__btn', {state: 'visible', timeout: 15_000});
    await page.waitForTimeout(500);
    await page.evaluate(() => {
      const p = document.querySelector('.chat-main')?.closest('openclaw-chat-pane') || document.querySelector('openclaw-chat-pane');
      localStorage.setItem('pinkie.metreStash.v1:' + p.state.sessionKey, JSON.stringify(Array.from({length: 20}, (_, i) =>
        ({id: String(i), text: '暂存草稿 ' + (i + 1) + '：这一条故意写长一点，看看菜单会不会撑出视口或者压住底栏', at: Date.now() - i * 60000}))));
      window.Pinkie.metreStash.paint();
    });
    let m = await shot(page, 'full', theme, width);
    check(m.inCombo && m.count === '20', `暂存键或计数不在输入框内：${JSON.stringify({inCombo: m.inCombo, count: m.count})}`);
    check(m.boxRect.x >= m.comboRect.x && m.boxRect.right <= m.comboRect.right && m.boxRect.y >= m.comboRect.y && m.boxRect.bottom <= m.comboRect.bottom,
      '暂存键超出输入框');
    check(overlap(m.boxRect, m.barRect) === 0, '暂存键压到底栏');
    // 底栏仍是一排：所有可见子项的垂直中心落在同一条带内
    const mids = m.items.map(n => n.r.y + n.r.height / 2);
    check(Math.max(...mids) - Math.min(...mids) <= 8, `底栏不止一排：${JSON.stringify(m.items.map(n => [n.text, Math.round(n.r.y)]))}`);
    // #739 起「详情」收进底栏最右的「…」，不再要求显示字样；只要底栏一排且「…」在。
    check(m.items.some(n => n.text === '…' || n.text === '⋯' || n.text === '...' || n.className.includes('perm-chip--stat')), '底栏缺少详情入口');
    await page.locator('.pk-stash__count').click();
    await page.waitForSelector('.pk-stash-menu', {state: 'visible', timeout: 5000});
    await page.waitForTimeout(300);
    m = await shot(page, 'menu', theme, width);
    check(m.rows === 20, `菜单不是 20 条：${m.rows}`);
    check(m.menu.x >= 0 && m.menu.y >= 0 && m.menu.right <= m.vw && m.menu.bottom <= m.vh,
      `菜单溢出视口：${JSON.stringify({menu: m.menu, vw: m.vw, vh: m.vh})}`);
    check(m.scrollW <= m.vw, `出现横向滚动：${m.scrollW} > ${m.vw}`);
    check(overlap(m.menu, m.barRect) === 0, `菜单压到底栏：${JSON.stringify({menu: m.menu, bar: m.barRect})}`);
    check(overlap(m.menu, m.boxRect) === 0 || m.menu.bottom <= m.boxRect.y + 1 || m.menu.y >= m.boxRect.bottom - 1, '菜单盖住暂存键');
    check(pageErrors.length === 0, `页面报错：${JSON.stringify(pageErrors)}`);
  } catch (error) {
    errors.push(`${theme} ${width}: ${error.message}`);
    try { await shot(page, 'failure', theme, width); } catch {}
  } finally { await context.close(); }
}
try {
  for (const theme of ['day', 'night']) for (const [width, height] of [[1440, 900], [820, 1180]]) await cell(theme, width, height);
} finally {
  await browser.close(); await server.close(); installed.cleanup();
  fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify({report, errors}, null, 2));
  fs.writeFileSync(path.join(out, 'shots.jsonl'), lines.map(row => JSON.stringify(row)).join('\n') + '\n');
}
console.log(`pr-shots: ${lines.length} 张 → ${out}`);
if (errors.length) throw new Error(errors.join('\n'));
