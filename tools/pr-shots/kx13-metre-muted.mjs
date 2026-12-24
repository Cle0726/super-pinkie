#!/usr/bin/env node
// 12-07 21:32 协调者裁定（灰字对比度）：碧琪 Metre 弱化色日 #77736B → #5E5A53、夜 #918D84 → #A4A097，输入框占位字去掉叠的 .85 透明度。
// 约定同 tools/pr-shots/minimal.mjs：node <脚本> --out <目录>，写 PNG + <目录>/shots.jsonl，另写 report.json。
// 真页面（tests/visual/lib/real-harness.mjs，metre-board 场景）+ 假网关；1440 / 820 × 日 / 夜，每格拍「改后」（本分支原样）和「改前」两张。
// 「改前」= 本页临时注入 origin/main 的旧弱化色和占位字 .85 透明度（不进产品文件）。
// 每张量：页面上字色等于弱化色、自己带字的元素（把自己和祖先 opacity 连乘，混到后面第一层不透明底上再算），以及输入框占位字。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';
import * as H from '../../tests/visual/lib/real-harness.mjs';

const args = process.argv.slice(2);
const at = args.indexOf('--out');
const out = path.resolve(at >= 0 && args[at + 1] ? args[at + 1] : process.env.PINKIE_SHOTS_OUT || 'shots');
fs.mkdirSync(out, {recursive: true});
const repoRoot = fileURLToPath(new URL('../../', import.meta.url));
const WIDTHS = [1440, 820], HEIGHT = 900, NEED = 4.5;

const P = ':not(#k1):not(#k2):not(#k3)';
const NIGHT = ':is([data-pinkie-night],[data-theme="dark"])';
const BEFORE_CSS = `html[data-laolao-mode="metre"]${P} { --metre-muted: #77736B; }
html[data-laolao-mode="metre"]${P}${NIGHT} { --metre-muted: #918D84; --metre-side-muted: #918D84; }
html[data-laolao-mode="metre"]${P} .agent-chat__input textarea::placeholder { opacity: 0.85 !important; }`;

const lines = [];
const save = (name, buf) => {
  const file = `${name}.png`;
  fs.writeFileSync(path.join(out, file), buf);
  lines.push({name, file, os: process.platform, browser: 'chromium', width: buf.readUInt32BE(16), height: buf.readUInt32BE(20), bytes: buf.length, sha256: crypto.createHash('sha256').update(buf).digest('hex')});
};
const settle = (page) => page.waitForFunction(
  () => document.getAnimations().filter((a) => a instanceof CSSTransition).every((a) => a.playState !== 'running'),
  null, {timeout: 5000},
).catch(() => {});

function readMuted() {
  const probe = document.createElement('i');
  probe.style.cssText = 'position:absolute;color:var(--metre-muted);background-color:var(--metre-side-muted)';
  document.body.append(probe);
  const tokens = {muted: getComputedStyle(probe).color, side: getComputedStyle(probe).backgroundColor};
  probe.remove();
  const rgb = (s) => {
    const n = (s.match(/-?[\d.]+(?:e-?\d+)?/g) || []).map(Number);
    if (/^color\(srgb\s/.test(s)) return n.map((v, i) => (i < 3 ? v * 255 : v));
    return n;
  };
  const lum = ([r, g, b]) => [r, g, b].map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; })
    .reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
  const ratio = (x, y) => { const a = lum(x), b = lum(y); return +((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)).toFixed(2); };
  const bgOf = (el) => {
    for (let n = el; n && n.nodeType === 1; n = n.parentElement) {
      const c = rgb(getComputedStyle(n).backgroundColor);
      if (c.length >= 3 && (c[3] === undefined || c[3] >= 0.99)) return c.slice(0, 3);
    }
    return rgb(getComputedStyle(document.documentElement).backgroundColor).slice(0, 3);
  };
  const opacityOf = (el) => { let op = 1; for (let n = el; n && n.nodeType === 1; n = n.parentElement) op *= Number(getComputedStyle(n).opacity); return op; };
  const hex = (c) => '#' + c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
  const items = [];
  for (const el of document.body.querySelectorAll('*')) {
    if (!(el instanceof HTMLElement) || el.closest('svg')) continue;
    const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    if (!own) continue;
    const cs = getComputedStyle(el);
    if ((cs.color !== tokens.muted && cs.color !== tokens.side) || cs.visibility === 'hidden' || cs.display === 'none') continue;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2 || r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth) continue;
    const op = opacityOf(el);
    if (op < 0.05) continue;
    const bg = bgOf(el), raw = rgb(cs.color), alpha = (raw[3] === undefined ? 1 : raw[3]) * op;
    const ink = raw.slice(0, 3).map((v, i) => alpha * v + (1 - alpha) * bg[i]);
    items.push({where: `${el.localName}.${[...el.classList].slice(0, 2).join('.')}`, text: el.textContent.trim().slice(0, 14), token: cs.color === tokens.muted ? 'muted' : 'side', ink: hex(ink), bg: hex(bg), opacity: +op.toFixed(2), ratio: ratio(ink, bg)});
  }
  let placeholder = null;
  const ta = document.querySelector('.agent-chat__input textarea');
  if (ta) {
    const ps = getComputedStyle(ta, '::placeholder');
    const bg = bgOf(ta), raw = rgb(ps.color), alpha = (raw[3] === undefined ? 1 : raw[3]) * Number(ps.opacity || 1) * opacityOf(ta);
    const ink = raw.slice(0, 3).map((v, i) => alpha * v + (1 - alpha) * bg[i]);
    placeholder = {text: ta.placeholder, color: ps.color, opacity: Number(ps.opacity || 1), ink: hex(ink), bg: hex(bg), ratio: ratio(ink, bg)};
  }
  return {tokens, items, placeholder};
}

const summary = (m) => {
  const muted = m.items.filter((i) => i.token === 'muted');
  return {tokens: m.tokens, count: m.items.length, min: m.items.length ? Math.min(...m.items.map((i) => i.ratio)) : null,
    mutedMin: muted.length ? Math.min(...muted.map((i) => i.ratio)) : null, low: m.items.filter((i) => i.ratio < NEED), placeholder: m.placeholder};
};

const report = {need: NEED, before: BEFORE_CSS, rows: []};
const installed = H.installRealControlUi({repoRoot});
const server = await H.startRealUiServer({controlUiDir: installed.controlUiDir, repoRoot, runDir: installed.runDir});
const browser = await H.launchRealBrowser();
try {
  for (const theme of ['day', 'night']) for (const width of WIDTHS) {
    const row = {theme, width, mode: null, after: null, before: null, errors: []};
    let opened;
    try {
      opened = await H.openRealScenePage(browser, server.origin, 'metre-board', theme, {timezoneId: 'Asia/Shanghai'});
      const {page} = opened;
      await page.setViewportSize({width, height: HEIGHT});
      await page.emulateMedia({contrast: 'no-preference'});
      await page.mouse.move(2, 2);
      row.mode = await page.evaluate(() => document.documentElement.getAttribute('data-laolao-mode'));
      if (row.mode !== 'metre') throw new Error(`not in Metre: ${row.mode}`);
      await page.waitForTimeout(800);
      await settle(page);
      save(`kx13-metre-muted-${width}-${theme}-after`, await page.screenshot({animations: 'disabled'}));
      const after = await page.evaluate(readMuted);
      const tag = await page.addStyleTag({content: BEFORE_CSS});
      await page.waitForTimeout(150);
      await settle(page);
      save(`kx13-metre-muted-${width}-${theme}-before`, await page.screenshot({animations: 'disabled'}));
      const before = await page.evaluate(readMuted);
      await tag.evaluate((n) => n.remove());
      row.after = {...summary(after), items: after.items};
      row.before = {...summary(before), items: before.items};
    } catch (error) {
      row.errors.push(String(error?.message || error).slice(0, 300));
    } finally {
      await opened?.context.close();
    }
    report.rows.push(row);
  }
} catch (error) {
  report.error = String(error?.message || error).slice(0, 300);
} finally {
  fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2));
  fs.appendFileSync(path.join(out, 'shots.jsonl'), lines.map((l) => JSON.stringify(l) + '\n').join(''));
  await browser.close();
  await server.close();
  installed.cleanup();
}

console.log(`pr-shots: ${lines.length} 张 → ${out}`);
console.log('theme\twidth\tvariant\tmuted\tn\tmin\tplaceholder');
const bad = [];
for (const r of report.rows) {
  for (const v of ['before', 'after']) {
    const m = r[v];
    if (!m) continue;
    const ph = m.placeholder ? `${m.placeholder.ratio}(${m.placeholder.ink}/${m.placeholder.bg} op ${m.placeholder.opacity})` : '-';
    console.log(`${r.theme}\t${r.width}\t${v}\t${m.tokens.muted}\t${m.count}\t${m.min ?? '-'}\t${ph}`);
    if (v === 'after') {
      for (const i of m.low) bad.push(`${r.theme}-${r.width} ${i.where}「${i.text}」${i.ratio} (${i.ink}/${i.bg} op ${i.opacity})`);
      if (!m.placeholder) bad.push(`${r.theme}-${r.width} 没量到输入框占位字`);
      else if (m.placeholder.ratio < NEED) bad.push(`${r.theme}-${r.width} 占位字 ${m.placeholder.ratio}`);
      if (!m.count) bad.push(`${r.theme}-${r.width} 没找到用弱化色的字`);
    }
  }
  for (const e of r.errors) console.log(`${r.theme}\t${r.width}\tERROR ${e}`);
}
if (bad.length) console.log(`LOW after: ${bad.join('; ')}`);
if (report.error || report.rows.some((r) => r.errors.length)) { console.log(`ERROR ${report.error || 'see report.json'}`); process.exitCode = 1; }
