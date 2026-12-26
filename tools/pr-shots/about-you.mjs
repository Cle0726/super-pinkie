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
await fetchCleCoreTarball();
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
];
const full = {on: true, loggedIn: true, sync: 'synced', canUndo: false, items};
const stub = data => `window.__about = ${JSON.stringify(data)};
window.__laolaoSidebar = {gwRequest: async (method, params) => {
  const data = window.__about;
  if (!method.startsWith('pinkie.about.')) return {};
  if (method === 'pinkie.about.forget') { data.before = data.items; data.items = data.items.filter(i => i.id !== params.id); data.canUndo = true; }
  if (method === 'pinkie.about.save') { data.before = data.items; data.items = data.items.map(i => i.id === params.id ? {...i, text: params.text, said: true} : i); data.canUndo = true; }
  if (method === 'pinkie.about.undo') { data.items = data.before; data.canUndo = false; }
  if (method === 'pinkie.about.clear') { data.items = []; data.canUndo = false; }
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
  member: {data: {...full, sync: 'member'}},
  empty: {data: {on: true, loggedIn: false, sync: 'local', canUndo: false, items: []}},
  off: {data: full, act: async p => { await card(p).getByRole('switch', {name: '记住这些'}).click(); await card(p).getByText('已关闭', {exact: false}).waitFor(); }},
};

const engine = process.env.PINKIE_SHOTS_ENGINE || process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium';
const browser = await playwright()[engine].launch({headless: true, ...(process.env.PINKIE_SHOTS_CHANNEL ? {channel: process.env.PINKIE_SHOTS_CHANNEL} : {})});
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
