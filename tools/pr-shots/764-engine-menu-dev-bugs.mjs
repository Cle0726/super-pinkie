#!/usr/bin/env node
// PR #764 截图脚本（照 tools/pr-shots/minimal.mjs 的约定：node <脚本> --out <目录>，写 PNG + <目录>/shots.jsonl）。
// 用户 11-30 开发版走查三处问题，一次性对比 before（main 的样子）/ after（本 PR）：
//   1) Codex 账号的套餐名 "ChatGPT Plus Subscription" 英文原文 → after 显示「ChatGPT Plus 订阅」；
//   2) 「＋ 再加一个账号」等三行标题和副标题挤在同一行折行 → after 标题/副标题分两行；
//   3) 引擎列表矮窗口时「放手程度」贴底、和列表最后一行互相压/切按钮 → after 挪到列表外面、永不重叠。
// 1440 / 820 × 日 / 夜，每格列表顶部 + 滚到底共两张，before/after 各一轮：共 16 张。
// 页面照 tests/metre-engine-menu-zh-labels.test.mjs / metre-engine-menu-levels-clip.test.mjs 搭：真的 Metre 皮肤和
// 引擎样式、真的引擎脚本，网关是假的（只在页面里回），不连网关、不碰用户会话。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {playwright} from '../study-desk/harness.mjs';

const args = process.argv.slice(2);
const at = args.indexOf('--out');
const out = path.resolve(at >= 0 && args[at + 1] ? args[at + 1] : process.env.PINKIE_SHOTS_OUT || 'shots');
fs.mkdirSync(out, {recursive: true});

const read = (name) => fs.readFileSync(fileURLToPath(new URL('../../ui/injections/' + name, import.meta.url)), 'utf8');
const skin = read('laolao-metre-skin.css');
const css = read('laolao-metre-engine.css');
const js = read('laolao-metre-engine.js');

// before：撤回本 PR 的三处改动，还原成 main 的样子。
const beforeCss = css.replace(
  '.pk-eng-menu__levels { flex: none; display: flex; flex-wrap: wrap; gap: 4px; padding: 8px 6px 4px; margin-top: 4px; border-top: 1px solid var(--pk-menu-rule, var(--metre-line, #E8E6DC)); }',
  '.pk-eng-menu__levels { display: flex; flex-wrap: wrap; gap: 4px; padding: 8px 6px 4px; margin-top: 4px; border-top: 1px solid var(--pk-menu-rule, var(--metre-line, #E8E6DC)); position: sticky; bottom: 0; background: var(--metre-surface, #fff); }');
if (beforeCss === css) { console.error('没找到 .pk-eng-menu__levels 规则，拍不了改之前的对照（CSS）'); process.exit(1); }
let beforeJs = js.replace("if ((catalog.levels || []).length) node.append(levels);", "if ((catalog.levels || []).length) body.append(levels);");
if (beforeJs === js) { console.error('没找到 node.append(levels)，拍不了改之前的对照（levels 挂载点）'); process.exit(1); }
beforeJs = beforeJs
  .replace(/pk-eng-menu__item pk-eng-menu__item--add/g, 'pk-eng-menu__item pk-eng-menu__item--row pk-eng-menu__item--add')
  .replace(/const planZh = text => \{[^]*?\};\n/, '')
  .replace(/row\.plan \? planZh\(row\.plan\) : ''/, 'row.plan');
if (!beforeJs.includes('pk-eng-menu__item--row pk-eng-menu__item--add')) { console.error('没能还原 add 行的 --row 布局'); process.exit(1); }
if (beforeJs.includes('planZh')) { console.error('没能去掉 planZh 翻译，对照拍不出英文原文'); process.exit(1); }

const row = (id, name, extra = {}) => ({id, name, state: 'ready', text: '', enabled: true, installed: true, signedIn: true, quota: {state: 'unknown'},
  setup: {canInstall: false, canAuthenticate: false}, guide: {install: '', login: '', loginHint: '', link: '', note: '', managedInstall: false, managedSignin: false},
  models: [{slug: 'm1', name: 'Model One', isDefault: true}], ...extra});
const ENGINES = [
  row('codex', 'Codex', {plan: 'ChatGPT Plus Subscription', version: '0.172.0'}),
  ...['Claude Code', 'Antigravity', 'Cursor', 'OpenCode', 'Grok Build', 'Kiro', 'Pi', 'fx', 'Muse Code'].map((n, i) => row('e' + i, n)),
];
const LEVELS = [
  {id: 'full-access', name: '全放手', hint: '命令和改文件都直接做；真有问题或缺账号才来问你'},
  {id: 'auto', name: '自己判断', hint: '常规操作自己批，拿不准的来问你'},
  {id: 'auto-accept-edits', name: '改文件不问', hint: '改文件直接做，跑命令等别的事先问你'},
  {id: 'approval-required', name: '每步都问', hint: '跑命令、改文件之前都先等你点头'},
];
const ACCOUNT_ENGINES = [{id: 'claudeAgent', name: 'Claude Code'}, {id: 'codex', name: 'Codex'}, {id: 'antigravity', name: 'Antigravity'}, {id: 'cursor', name: 'Cursor'}];

const page = (style, night) => `<!doctype html><html data-laolao-mode="metre"${night ? ' data-pinkie-night' : ''} lang="zh-CN"><head>
<style>${skin}</style><style>${style}</style>
<style>body{margin:0}.chat-main{position:relative;width:100vw;height:100vh;display:flex;flex-direction:column;justify-content:flex-end}</style></head><body>
<div class="chat-main"><div class="chat-thread" style="flex:1"></div>
<div class="agent-chat__composer-controls" style="display:flex;gap:4px;padding:12px"><div class="pinkie-chip pinkie-baton"></div></div></div></body></html>`;

function mockGateway({engines, levels, accountEngines}) {
  window.__laolaoToast = () => {};
  window.__laolaoSidebar = {gwRequest: async (method, params) => {
    if (method === 'pinkie.engines.session') return {sessionKey: params.sessionKey, pref: {engine: 'metre', level: 'auto-accept-edits'}, summary: null, error: '', service: {running: true}};
    if (method === 'pinkie.engines.catalog') return {enabled: true, running: true, source: 'live', levels, engines, accountEngines};
    if (method === 'pinkie.engines.players') return {players: [], roles: []};
    return {};
  }};
}

const STATES = [
  {variant: 'before', css: beforeCss, js: beforeJs},
  {variant: 'after', css, js},
];

const engine = process.env.PINKIE_SHOTS_ENGINE || 'chromium';
const channel = process.env.PINKIE_UI_CHANNEL;
const browser = await playwright()[engine].launch({headless: true, ...(engine === 'chromium' && channel ? {channel} : {})});
const lines = [];
const checks = [];
const ORIGIN = 'http://127.0.0.1:30764';
try {
  for (const width of [1440, 820]) for (const night of [false, true]) for (const one of STATES) {
    const height = 900, tag = `${width}-${night ? 'night' : 'day'}`;
    const ctx = await browser.newContext({viewport: {width, height}, colorScheme: night ? 'dark' : 'light', locale: 'zh-CN'});
    const tab = await ctx.newPage();
    try {
      await tab.route(ORIGIN + '/**', (route) => route.fulfill({contentType: 'text/html', body: page(one.css, night)}));
      await tab.goto(ORIGIN + '/chat?session=agent%3Ametre%3Ashots764');
      await tab.evaluate(mockGateway, {engines: ENGINES, levels: LEVELS, accountEngines: ACCOUNT_ENGINES});
      await tab.addScriptTag({content: one.js});
      const chip = tab.locator('.agent-chat__composer-controls > .pk-eng-chip').first();
      await chip.waitFor({timeout: 15_000});
      await chip.click();
      await tab.locator('.pk-eng-menu .pk-eng-menu__item').first().waitFor({timeout: 15_000});
      await tab.mouse.move(0, 0);
      await tab.waitForTimeout(250);
      for (const pos of ['top', 'end']) {
        if (pos === 'end') {
          await tab.evaluate(() => { const b = document.querySelector('.pk-eng-menu .pk-eng-menu__body'); if (b) b.scrollTop = b.scrollHeight; });
          await tab.waitForTimeout(250);
        }
        const probe = await tab.evaluate(() => {
          const menu = document.querySelector('.pk-eng-menu'), body = menu.querySelector('.pk-eng-menu__body'), levels = menu.querySelector('.pk-eng-menu__levels');
          const note = [...menu.querySelectorAll('.pk-eng-menu__item')].find((el) => el.textContent.includes('Codex'))?.querySelector('.pk-eng-menu__note')?.textContent || '';
          const addRow = [...menu.querySelectorAll('.pk-eng-menu__item--add')].find((el) => el.textContent.includes('再加一个账号'));
          const nameBox = addRow?.querySelector('.pk-eng-menu__name')?.getBoundingClientRect();
          const noteBox = addRow?.querySelector('.pk-eng-menu__note')?.getBoundingClientRect();
          const segs = [...menu.querySelectorAll('.pk-eng-menu__levels .pk-eng-seg')];
          const menuBox = menu.getBoundingClientRect();
          const visible = Math.min(body.getBoundingClientRect().bottom, menuBox.bottom - parseFloat(getComputedStyle(menu).borderBottomWidth), innerHeight);
          const segOver = segs.length ? Math.max(...segs.map((s) => s.getBoundingClientRect().bottom)) - visible : null;
          const bodyBox = body.getBoundingClientRect(), levelsBox = levels ? levels.getBoundingClientRect() : null;
          return {
            note, segCount: segs.length, segOver: segOver == null ? null : Math.round(segOver * 100) / 100,
            addSeparateLines: !!(nameBox && noteBox) && noteBox.y - nameBox.y > 8,
            levelsOverlapsList: levelsBox ? levelsBox.top < bodyBox.bottom - 0.5 : null,
          };
        });
        const name = `764-${one.variant}-${tag}-${pos}`, file = name + '.png';
        const buf = await tab.screenshot({path: path.join(out, file)});
        const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
        lines.push({name, file, os: process.platform, browser: engine, width, height, bytes: buf.length, sha256, ...probe});
        checks.push({variant: one.variant, tag, pos, ...probe});
      }
    } finally {
      await ctx.close();
    }
  }
} finally {
  await browser.close();
}
fs.appendFileSync(path.join(out, 'shots.jsonl'), lines.map((l) => JSON.stringify(l) + '\n').join(''));
fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(checks, null, 1));
console.log(`pr-shots #764: ${lines.length} 张 → ${out}`);
if (lines.length !== 16) { console.error('expected 16 shots'); process.exit(1); }

const bad = [];
for (const c of checks) {
  if (c.variant === 'before') {
    if (/ChatGPT Plus 订阅/.test(c.note)) bad.push(`${c.tag}/${c.pos}: before 不该已经是中文：${c.note}`);
    if (c.addSeparateLines) bad.push(`${c.tag}/${c.pos}: before 的加账号行不该已经分两行`);
  } else {
    if (!/ChatGPT Plus 订阅/.test(c.note)) bad.push(`${c.tag}/${c.pos}: after 没翻成中文：${c.note}`);
    if (/\bSubscription\b/.test(c.note)) bad.push(`${c.tag}/${c.pos}: after 仍有英文原文：${c.note}`);
    if (!c.addSeparateLines) bad.push(`${c.tag}/${c.pos}: after 的加账号行没分两行`);
    if (c.segCount !== 4) bad.push(`${c.tag}/${c.pos}: after 档位按钮数不对：${c.segCount}`);
    if (c.segOver != null && c.segOver > 0.5) bad.push(`${c.tag}/${c.pos}: after 档位按钮仍被切：超出 ${c.segOver}px`);
    if (c.levelsOverlapsList !== false) bad.push(`${c.tag}/${c.pos}: after 放手程度仍与列表重叠`);
  }
}
if (bad.length) { console.error(bad.join('\n')); process.exit(1); }
