#!/usr/bin/env node
// 「记住的你」设置卡片截图：原生 Core 常用设置样式 + laolao-about-you.js，网关用桩。顺手走一遍改、删、撤销、清空、开关。
// 约定照 tools/pr-shots/minimal.mjs：node <脚本> --out <目录>，写 PNG + <目录>/shots.jsonl。不连网关、不碰用户会话。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {playwright} from '../study-desk/harness.mjs';
import {fetchCleCoreTarball} from '../core/manifest.mjs';
import {bootControlUi} from '../../tests/helpers/control-ui-native.mjs';
import {settingsUserStyles} from '../../tests/helpers/settings-user-style.mjs';

// pr-shots 工作流没有取内核那一步，设置页样式在内核里，这里自己取（版本和 SHA-256 按 core-manifest.json 钉死）。
await fetchCleCoreTarball({cacheDir: process.env.PINKIE_CORE_CACHE_DIR});
const args = process.argv.slice(2);
const at = args.indexOf('--out');
const out = path.resolve(at >= 0 && args[at + 1] ? args[at + 1] : process.env.PINKIE_SHOTS_OUT || 'shots');
fs.mkdirSync(out, {recursive: true});
const read = name => fs.readFileSync(fileURLToPath(new URL(`../../ui/injections/${name}`, import.meta.url)), 'utf8');

const items = [
  {id: 'a', kind: 'name', text: '阿哲', said: true},
  {id: 'b', kind: 'tone', text: '说话口语一点，先说结论', said: true},
  {id: 'c', kind: 'habit', text: '改完先跑一遍测试再告诉我', said: false},
  {id: 'd', kind: 'dontask', text: '像「要放到桌面还是下载文件夹？」这样的事', said: true},
  {id: 'e', kind: 'dontask', text: '文件命名这种小事别问我', said: true},
  {id: 'f', kind: 'like', scene: 'PPT', text: '标题用深色，不用渐变', said: true},
  {id: 'g', kind: 'like', scene: 'PPT', text: '图表不要网格线', said: false},
  {id: 'h', kind: 'like', scene: '文案和邮件', text: '不用表情符号', said: true},
  {id: 'i', kind: 'sample', scene: 'PPT', text: '三季度汇报', said: true, look: ['尺寸：16:9，12 页', '底色：#F7F5F0', '主要颜色：#1F3A5F、#E07A5F', '文字颜色：#333333', '字体：微软雅黑']},
];
const full = {on: true, cloud: true, loggedIn: true, sync: 'synced', canUndo: false, items};
const stub = data => `window.__about = ${JSON.stringify(data)};
window.__laolaoSidebar = {gwRequest: async (method, params) => {
  const data = window.__about;
  if (!method.startsWith('pinkie.about.')) return {};
  if (method === 'pinkie.about.forget') { data.before = data.items; data.items = data.items.filter(i => i.id !== params.id); data.canUndo = true; }
  if (method === 'pinkie.about.save') { data.before = data.items; data.items = data.items.map(i => i.id === params.id ? {...i, text: params.text, said: true} : i); data.canUndo = true; }
  if (method === 'pinkie.about.undo') { data.items = data.before; data.canUndo = false; }
  if (method === 'pinkie.about.clear') { data.items = []; data.canUndo = false; }
  if (method === 'pinkie.about.cloud') { data.cloud = params.on; data.sync = params.on ? 'synced' : 'local'; }
  if (method === 'pinkie.about.set') data.on = params.on;
  return JSON.parse(JSON.stringify(data));
}};`;
const page = theme => `<!doctype html><html ${theme}><head><meta charset="utf-8"></head><body style="margin:0">
  <section id="laolao-user-settings" class="pinkie-user-settings" style="position:static;min-height:100vh"><div id="host" style="max-width:760px;margin:0 auto;padding:24px 16px"></div></section></body></html>`;

// 只在这张卡片里找元素：内核启动后页面上还有别的面板，有重名的字。
const card = p => p.locator('#pinkie-about-you');
const SCENES = {
  items: {data: full},
  edit: {data: full, act: async p => { await card(p).getByRole('button', {name: '修改：阿哲'}).click(); await card(p).getByRole('textbox', {name: '修改这一条'}).waitFor(); }},
  edited: {data: full, act: async p => {
    await card(p).getByRole('button', {name: '修改：阿哲'}).click();
    await card(p).getByRole('textbox', {name: '修改这一条'}).fill('哲哥');
    await p.keyboard.press('Enter');
    await card(p).getByText('哲哥', {exact: true}).waitFor();
  }},
  deleted: {data: full, act: async p => {
    await card(p).getByRole('button', {name: /^删掉：改完/}).click();
    await card(p).getByRole('button', {name: '撤销上一步'}).waitFor();
    if (await card(p).getByText('改完先跑一遍测试再告诉我').count()) throw new Error('删掉的条目还在');
    await card(p).getByRole('button', {name: '撤销上一步'}).click();
    await card(p).getByText('改完先跑一遍测试再告诉我').waitFor();
    await card(p).getByRole('button', {name: /^删掉：改完/}).click();
  }},
  clear: {data: full, act: async p => { await card(p).getByRole('button', {name: '全部清空'}).click(); await card(p).getByRole('button', {name: '确定清空'}).waitFor(); }},
  local: {data: full, act: async p => {
    const cloud = card(p).getByRole('switch', {name: '跨设备同步与云端整理'});
    await cloud.click();
    await card(p).getByText('仅本机', {exact:true}).waitFor();
    if (await cloud.getAttribute('aria-checked') !== 'false') throw new Error('同步未关闭');
  }},
  member: {data: {...full, sync: 'partly'}},
  empty: {data: {on: true, loggedIn: false, sync: 'local', canUndo: false, items: []}},
  off: {data: full, act: async p => { await card(p).getByRole('switch', {name: '记住这些'}).click(); await card(p).getByText('已关闭', {exact: false}).waitFor(); }},
};

// 出图之外顺手量一下卡片：字有没有被截、有没有叠在一起或伸出卡片、按钮会不会太矮或折行、字和底色的对比够不够。
// 只打印，不让任务失败；看日志里的 layout 行。
const measure = () => {
  const root = document.getElementById('pinkie-about-you'), out = new Set(), frame = root.getBoundingClientRect();
  const shown = el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden'; };
  const label = el => (el.textContent || el.value || el.getAttribute('aria-label') || el.tagName).trim().slice(0, 14);
  const parts = [...root.querySelectorAll('button, input, span, h3, h4, p')].filter(el => shown(el) && (el.tagName === 'BUTTON' || !el.children.length) && (el.tagName === 'INPUT' || el.tagName === 'BUTTON' || el.textContent.trim()));
  const top = parts.filter(el => !parts.some(other => other !== el && other.contains(el)));
  for (const el of top) {
    const r = el.getBoundingClientRect(), style = getComputedStyle(el);
    if (el.tagName !== 'INPUT' && el.scrollWidth > el.clientWidth + 1 && style.overflowX !== 'visible') out.add(`截断 ${label(el)}`);
    if (r.right > frame.right + 1 || r.left < frame.left - 1) out.add(`伸出卡片 ${label(el)}`);
    if (el.tagName === 'BUTTON' && el.getAttribute('role') !== 'switch') {
      if (r.height < 24) out.add(`按钮矮 ${label(el)} ${Math.round(r.height)}px`);
      if (el.scrollHeight > parseFloat(style.fontSize) * 2.6 && r.height > parseFloat(style.fontSize) * 2.8) out.add(`按钮折行 ${label(el)} ${Math.round(r.height)}px`);
    }
  }
  for (let i = 0; i < top.length; i += 1) for (let j = i + 1; j < top.length; j += 1) {
    const a = top[i].getBoundingClientRect(), b = top[j].getBoundingClientRect();
    const w = Math.min(a.right, b.right) - Math.max(a.left, b.left), h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
    if (w > 2 && h > 2) out.add(`叠住 ${label(top[i])} | ${label(top[j])}`);
  }
  const canvas = document.createElement('canvas'); canvas.width = canvas.height = 1;
  const paint = canvas.getContext('2d', {willReadFrequently: true});
  const rgba = color => { paint.clearRect(0, 0, 1, 1); paint.fillStyle = '#000'; paint.fillStyle = color; paint.fillRect(0, 0, 1, 1); const d = paint.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3] / 255]; };
  const over = (front, back) => [0, 1, 2].map(k => front[k] * front[3] + back[k] * (1 - front[3])).concat(1);
  const backdrop = el => {
    const layers = [];
    for (let node = el; node; node = node.parentElement) { const c = rgba(getComputedStyle(node).backgroundColor); if (c[3] > 0) layers.push(c); if (c[3] >= 0.999) break; }
    if (!layers.length || layers.at(-1)[3] < 0.999) layers.push(document.documentElement.hasAttribute('data-pinkie-night') ? [24, 18, 24, 1] : [255, 255, 255, 1]);
    return layers.reduceRight((under, layer) => over(layer, under));
  };
  const light = c => { const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
  let lowest = 99, where = '';
  for (const el of top) {
    if (!el.textContent.trim() || el.disabled) continue;
    const under = backdrop(el), ink = over(rgba(getComputedStyle(el).color), under), [hi, lo] = [light(ink), light(under)].sort((x, y) => y - x), ratio = (hi + 0.05) / (lo + 0.05);
    if (ratio < lowest) { lowest = ratio; where = label(el); }
  }
  return {problems: [...out], lowest: Math.round(lowest * 100) / 100, where};
};
const engine = process.env.PINKIE_SHOTS_ENGINE || process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium';
const browser = await playwright()[engine === 'msedge' ? 'chromium' : engine].launch({headless: true, ...(engine === 'msedge' ? {channel: engine} : process.env.PINKIE_SHOTS_CHANNEL ? {channel: process.env.PINKIE_SHOTS_CHANNEL} : {})});
const lines = [];
try {
  for (const [label, theme] of [['day', 'data-theme-mode="light"'], ['night', 'data-theme-mode="dark" data-pinkie-night']]) {
    for (const [scene, {data, act}] of Object.entries(SCENES)) {
      for (const width of ['items', 'edit'].includes(scene) ? [1100, 420] : [1100]) {
        const p = await browser.newPage({serviceWorkers: 'block', viewport: {width, height: 720}});
        const pageErrors = [];
        p.on('pageerror', error => pageErrors.push(error.message));
        p.setDefaultTimeout(8000);
        await p.route('**/*', route => route.abort());
        await p.route('http://127.0.0.1:30131/**', route => route.fulfill({contentType: 'text/html; charset=utf-8', body: page(theme)}));
        await p.goto('http://127.0.0.1:30131/settings');
        await p.addStyleTag({content: await settingsUserStyles(p)});
        await p.addStyleTag({content: read('laolao-about-you.css')});
        for (const content of [stub(data), read('laolao-about-you.js')]) await p.addScriptTag({content});
        await bootControlUi(p, () => typeof window.Pinkie?.pageTools?.putIcon === 'function');
        await p.evaluate(() => window.Pinkie.about.mount(document.getElementById('host')));
        await p.waitForSelector('#pinkie-about-you:not([hidden])');
        if (act) await act(p);
        await p.evaluate(() => document.fonts.ready);
        await p.waitForTimeout(250);
        if (pageErrors.length) throw new Error(`about-you ${scene}/${width}/${label}: ${pageErrors.join('; ')}`);
        // 内容不能把页面撑出横向滚动。
        const wide = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        if (wide > 1) throw new Error(`about-you ${scene}/${width}/${label}: 横向多出 ${wide}px`);
        const seen = await p.evaluate(measure);
        console.log(`layout ${scene}/${width}/${label}: 最低对比 ${seen.lowest}（${seen.where}）${seen.problems.length ? '；' + seen.problems.join('；') : ''}`);
        const name = `about-you-${scene}-${width}-${label}`;
        const buf = await p.screenshot({path: path.join(out, `${name}.png`), fullPage: true});
        await p.close();
        lines.push({name, file: `${name}.png`, os: process.platform, browser: engine, width, height: 720, bytes: buf.length, sha256: crypto.createHash('sha256').update(buf).digest('hex')});
      }
    }
  }
} finally { await browser.close(); }
fs.appendFileSync(path.join(out, 'shots.jsonl'), lines.map(l => JSON.stringify(l) + '\n').join(''));
console.log(`pr-shots: ${lines.length} 张 → ${out}`);
