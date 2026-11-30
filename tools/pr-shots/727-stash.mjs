#!/usr/bin/env node
// #727：真页面拍 Metre 草稿暂存，CI 上运行，不连接正式网关。
// 1440 / 820 × 日 / 夜：空输入、可暂存、菜单、输入非空禁止取回、取回、满额、存储损坏及写入失败。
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
const engine = String(H.resolveRealEngine() || 'chromium');
const browser = await H.launchRealBrowser(engine);
const lines = [], report = [], errors = [];
const composer = '.agent-chat__composer-combobox textarea';

async function shot(page, state, theme, width) {
  const observed = await page.evaluate(() => {
    const b = document.querySelector('.pk-stash__btn');
    const count = document.querySelector('.pk-stash__count');
    const menu = document.querySelector('.pk-stash-menu');
    const box = document.querySelector('.pk-stash'), combo = document.querySelector('.agent-chat__composer-combobox');
    const mic = [...document.querySelectorAll('.agent-chat__input button.chat-send-btn')].find(n => { const r = n.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(n).visibility === 'visible'; });
    const rect = n => { const r = n?.getBoundingClientRect(); return r && {x:r.x, y:r.y, width:r.width, height:r.height}; };
    const css = n => n && getComputedStyle(n);
    const rgb = value => (value.match(/[\d.]+/g) || []).slice(0, 3).map(Number);
    const lum = color => rgb(color).map(v => { v /= 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }).reduce((a,v,i) => a + v * [.2126,.7152,.0722][i], 0);
    const fg = lum(css(b).color), bg = lum(css(combo).backgroundColor);
    const contrast = (Math.max(fg,bg)+.05)/(Math.min(fg,bg)+.05);
    return {fixed: box?.parentElement === combo && combo.firstElementChild === box, button: rect(b), mic: rect(mic), contrast, opacity: css(b).opacity, color: css(b).color, background: css(combo).backgroundColor, draft: document.querySelector('.agent-chat__composer-combobox textarea')?.value,
      disabled: b?.parentElement?.getAttribute('aria-disabled') === 'true', tip: b?.dataset.pinkieTooltip, notice: document.querySelector('.pk-stash__notice')?.textContent,
      count: count && !count.hidden ? count.textContent : null,
      rows: menu?.querySelectorAll('.pk-stash-menu__row').length || 0,
      takeDisabled: menu?.querySelector('.pk-stash-menu__btn--take')?.disabled ?? null};
  });
  const name = `727-stash-${state}-${theme}-${width}`, file = `${name}.png`;
  const buf = await page.screenshot({path: path.join(out, file), animations: 'disabled', caret: 'hide'});
  lines.push({name, file, os: process.platform, browser: engine, width: buf.readUInt32BE(16), height: buf.readUInt32BE(20),
    bytes: buf.length, sha256: crypto.createHash('sha256').update(buf).digest('hex')});
  report.push({state, theme, width, ...observed});
  check(observed.fixed && observed.button && observed.mic, `fixed parent or controls missing: ${JSON.stringify(observed)}`);
  check(observed.button.width === observed.mic.width && observed.button.height === observed.mic.height && Math.abs(observed.button.y - observed.mic.y) <= 2 && observed.button.x + observed.button.width <= observed.mic.x, `button alignment: ${JSON.stringify(observed)}`);
  check(Number(observed.opacity) === 1 && observed.contrast >= (observed.disabled ? 3 : 4.5), `contrast: ${JSON.stringify(observed)}`);
  return observed;
}
function check(ok, detail) { if (!ok) throw new Error(detail); }
async function cell(theme, width, height) {
  const {context, page, pageErrors} = await H.openRealScenePage(browser, server.origin, 'metre-board', theme);
  try {
    await page.setViewportSize({width, height});
    await page.evaluate(() => window.__pinkieMetreBoard?.close?.());
    await page.waitForSelector('.pk-stash__btn', {state: 'visible', timeout: 15_000});
    await page.locator(composer).fill('');
    let s = await shot(page, 'empty', theme, width);
    check(s.disabled && s.count === null, '空输入状态不正确');
    await page.locator(composer).fill('准备整理发布检查的草稿');
    s = await shot(page, 'ready', theme, width);
    check(!s.disabled, '输入后不能暂存');
    await page.locator('.pk-stash__btn').click();
    await page.locator('.pk-stash__count').click();
    s = await shot(page, 'menu', theme, width);
    check(s.count === '1' && s.rows === 1 && s.takeDisabled === false, '暂存菜单状态不正确');
    await page.locator(composer).fill('另一段正在编辑的内容');
    s = await shot(page, 'occupied', theme, width);
    check(s.takeDisabled === true, '输入非空时取回没有禁用');
    await page.locator(composer).fill('');
    await page.locator('.pk-stash-menu__btn--take').click();
    s = await shot(page, 'restored', theme, width);
    check(s.draft === '准备整理发布检查的草稿' && s.count === null, '取回状态不正确');
    await page.evaluate(() => {
      const p = document.querySelector('.chat-main')?.closest('openclaw-chat-pane') || document.querySelector('openclaw-chat-pane');
      const key = 'pinkie.metreStash.v1:' + p.state.sessionKey;
      localStorage.setItem(key, JSON.stringify(Array.from({length: 20}, (_, i) => ({id: String(i), text: '暂存草稿 ' + (i + 1), at: Date.now()}))));
      window.Pinkie.metreStash.paint();
    });
    s = await shot(page, 'full', theme, width);
    check(s.disabled && s.count === '20' && s.notice.includes('已满'), '满额状态不正确');
    await page.locator('.pk-stash__count').click();
    s = await shot(page, 'full-menu', theme, width);
    check(s.rows === 20, '满额菜单没有 20 条');
    await page.keyboard.press('Escape');
    await page.evaluate(() => {
      const p = document.querySelector('.chat-main')?.closest('openclaw-chat-pane') || document.querySelector('openclaw-chat-pane');
      localStorage.setItem('pinkie.metreStash.v1:' + p.state.sessionKey, '{bad json');
      window.Pinkie.metreStash.paint();
    });
    s = await shot(page, 'storage-error', theme, width);
    check(s.disabled && s.notice.includes('不可用') && s.draft === '准备整理发布检查的草稿', '存储损坏时没有保留输入');
    await page.evaluate(() => {
      const p = document.querySelector('.chat-main')?.closest('openclaw-chat-pane') || document.querySelector('openclaw-chat-pane');
      localStorage.removeItem('pinkie.metreStash.v1:' + p.state.sessionKey);
      window.Pinkie.metreStash.paint();
      Storage.prototype.setItem = () => { throw new Error('模拟存储空间不足'); };
    });
    await page.locator('.pk-stash__btn').click();
    s = await shot(page, 'write-error', theme, width);
    check(s.notice.includes('不可用') && s.draft === '准备整理发布检查的草稿', '写入失败时没有提示并保留输入');
    report.push({theme, width, pageErrors});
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
  fs.writeFileSync(path.join(out, 'shots.jsonl'), lines.map((row) => JSON.stringify(row)).join('\n') + '\n');
}
console.log(`pr-shots: ${lines.length} 张 → ${out}`);
if (errors.length) throw new Error(errors.join('\n'));
