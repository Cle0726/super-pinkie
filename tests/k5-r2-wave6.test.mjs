import {withNativeWhiteboard} from './helpers/native-whiteboard.mjs';
// K5 Round-2 Wave-6 复发防护：Round 2 真浏览器 QA 里逐条确认过的前端缺陷。
// 1. 学习台左上角星标「切换模式」按钮的选择器：模式切换器本身就是 button.laolao-mode-switcher，
//    不是它的子 button，旧选择器永远取到 null，点星标打不开模式菜单。
// 2. 学习台营地：夜间选中胶囊过白、1280×720 下小书压到「地图」文字 / 右栏裁掉今日列表、夜间空心星几乎看不见、
//    夜间未来周格 opacity 太低。所有 1280×720 的收紧都只能在 max-height:760px 里，1440×900 的默认版式不动。
// 3. 工作台分屏把模型选择器挤成一个字母 H：项目模式下项目路径限宽、模型名保留可读最小宽度。
// 4. Metre 引擎菜单最后一项被底部渐变裁半：滚动区补 padding-bottom。
// 5. macOS 白板缩放提示写成 Ctrl：按平台改成 ⌘。
// 另外守住 6 个注入文件的行数与 !important 计数不变（baseline.json 是棘轮）。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {controlStyles} from '../tools/study-desk/control-assets.mjs';
import {workbenchRules} from '../tools/study-desk/workbench-style.mjs';
import {findSkinRules, selectorKey} from './helpers/native-skin-style.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const baseline = JSON.parse(fs.readFileSync(path.join(ROOT, 'tools/health/baseline.json'), 'utf8').replace(/^﻿/, ''));
const exceptions = JSON.parse(fs.readFileSync(path.join(ROOT, 'tools/health/exceptions.json'), 'utf8').replace(/^﻿/, ''));
// 棘轮的实际允许值：有对应例外条目时用例外值（例如 game-hud / workbench / metre-engine 的 B 类行数），否则用基线。
const allowed = (file, metric) => {
  const entry = exceptions.find(e => e.file === file && e.metric === metric);
  return entry ? entry.value : baseline.injections[file][metric];
};

// 与 tools/health/measure.mjs 的 lines() 一致：数换行，末尾没换行时补 1。
const countLines = text => {
  let total = Number(text.length > 0 && !text.endsWith('\n'));
  for (let i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', i + 1)) total++;
  return total;
};

// 学习台星标直接点击模式按钮的行为由 study-desk-ui.test.cjs 在浏览器验证。
// 营地日夜配色和 720p 紧凑布局现由内核 study-game-modes.test.ts 覆盖。
test('视觉基线是 1280×800（不是 1440×900），本波只动非基线的夜间配色与 max-height 布局', () => {
  const png = fs.readFileSync(path.join(ROOT, 'tests/visual/baseline/study-desk-day.png'));
  // PNG IHDR：宽高在 16..24 字节，大端 uint32。
  const width = png.readUInt32BE(16);
  const height = png.readUInt32BE(20);
  assert.equal(width, 1280, 'study-desk-day 基线宽应为 1280');
  assert.equal(height, 800, 'study-desk-day 基线高应为 800');
  // 基线高度 800 > 760，所以 max-height:760px 的紧凑规则不会命中 1280×800 基线。
  assert.ok(height > 760, '紧凑规则阈值必须低于基线高度，否则会改到基线像素');
});

test('P1-N4 夜间空心星描边提到 #6F617D，实心星不变', async () => {
  const css = await controlStyles('.pk-star:not([data-s])', '.pk-star[data-s=half]');
  const rule = /:is\(#pinkie-study-desk\[data-theme=["']?night["']?\],html\[data-theme-mode=["']?dark["']?\]\) \.pk-ink \.pk-star:not\(\[data-s\]\)[^{]*\{([^}]*)\}/.exec(css);
  assert.ok(rule, '缺少原生夜间空心星规则');
  assert.match(rule[1], /--ss:\s*#6f617d\b/i);
  const base = /(?:^|})\.pk-star\{([^}]*)\}/.exec(css);
  assert.ok(base, '基础原生星规则缺失');
  assert.match(base[1], /--ss:\s*var\(--pk-rule-2\)/);
  for (const state of ['half', 'full', 'gold']) {
    const item = new RegExp('\\.pk-star\\[data-s=["\']?' + state + '["\']?\\]\\{([^}]*)\\}').exec(css);
    assert.ok(item, `找不到原生 .pk-star[data-s="${state}"] 规则`);
    assert.doesNotMatch(item[1], /#6f617d/i);
  }
});

test('P2-N1 夜间未来周格 opacity 提到 .68，白天仍是 .4', async () => {
  for (const [selector, opacity] of [
    ['#pinkie-study-desk .pk-week-cell[data-state="future"]', '0.4'],
    ['#pinkie-study-desk[data-theme="night"] .pk-week-cell[data-state="future"]', '0.68'],
  ]) {
    const rules = (await findSkinRules(selector, {property: 'opacity'})).filter(rule =>
      selectorKey(rule.selector) === selectorKey(selector) && rule.at.length === 0);
    assert.equal(rules.length, 1, `缺少原生未来周格规则 ${selector}`);
    assert.equal(rules[0].decl.opacity, opacity);
    assert.equal(rules[0].important.includes('opacity'), false);
  }
});

test('P1-N5 工作台分屏：项目路径限宽、模型选择器保留可读最小宽度，不再挤成「H」', async () => {
  const base = 'html[data-pinkie-wb="on"]';
  const [model] = await workbenchRules(base + ' .chat-composer-model-control');
  assert.equal(model.decl['max-width'], '150px');
  assert.equal(model.decl['min-width'], '76px');
  const [scope] = await workbenchRules(base + '[data-laolao-mode="project"] #laolao-project-scope');
  for(const [key,value] of Object.entries({'max-width':'84px',overflow:'hidden','text-overflow':'ellipsis','white-space':'nowrap'})) assert.equal(scope.decl[key],value,key);
  assert.doesNotMatch(scope.body,/!important/);
});

test('P2-N5 Metre 引擎菜单滚动区补 padding-bottom，最后一项不再被底部渐变裁半', () => {
  const css = read('ui/injections/laolao-metre-engine.css');
  const body = css.split('\n').find(line => line.startsWith('.pk-eng-menu__body {'));
  assert.ok(body, '找不到 .pk-eng-menu__body 规则');
  assert.match(body, /padding-bottom: 10px;/, '滚动区底部要留 10px，最后一项才有呼吸空间');
});

test('P2-N8 白板缩放提示按平台显示 ⌘ / Ctrl', async () => {
  for (const [platform, key] of [['MacIntel','⌘'],['Linux x86_64','Ctrl']]) {
    await withNativeWhiteboard(async page => {
      const hint=await page.locator('.pk-whiteboard__status').innerText();
      assert.ok(hint.endsWith(' · '+key+' + 滚轮缩放'), platform+': '+hint);
    },platform);
  }
});

test('本波剩余注入文件的行数与 !important 计数与基线/例外一致（棘轮）', () => {
  const retired = 'ui/injections/laolao-desk-reward.css';
  assert.equal(fs.existsSync(path.join(ROOT, retired)), false, '奖励层旧表已由内核接管');
  assert.equal(Object.hasOwn(baseline.injections, retired), false, '已退役的旧表不再占用棘轮基线');
  const board = 'ui/injections/laolao-whiteboard.js';
  assert.equal(fs.existsSync(path.join(ROOT, board)), false);
  assert.equal(Object.hasOwn(baseline.injections, board), false);
  const workbench = 'ui/injections/laolao-workbench.css';
  assert.equal(fs.existsSync(path.join(ROOT, workbench)), false);
  assert.equal(Object.hasOwn(baseline.injections, workbench), false);
  const files = [
    'ui/injections/laolao-metre-engine.css',
  ];
  for (const file of files) {
    const base = baseline.injections[file];
    assert.ok(base, `baseline.json 缺少 ${file}`);
    const text = read(file);
    const lineLimit = allowed(file, 'lines');
    assert.equal(countLines(text), lineLimit, `${file}：行数必须保持基线/例外 ${lineLimit}`);
    const important = [...text.matchAll(/!\s*important\b/gi)].length;
    const importantLimit = allowed(file, 'important');
    assert.equal(important, importantLimit, `${file}：!important 计数必须保持基线/例外 ${importantLimit}`);
  }
});
