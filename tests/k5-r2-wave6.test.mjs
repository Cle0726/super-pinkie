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

test('P1-N4 学习台「切换模式」按钮直接点 .laolao-mode-switcher 本身（不是它的子 button）', () => {
  const js = read('ui/injections/laolao-study-desk.js');
  assert.match(js, /document\.querySelector\('\.laolao-mode-switcher, \.laolao-mode-button'\)\?\.click\(\)/,
    '星标按钮应直接匹配 button.laolao-mode-switcher（或其别名 .laolao-mode-button）');
  assert.doesNotMatch(js, /document\.querySelector\('\.laolao-mode-switcher button, \.laolao-mode-button'\)/,
    '旧选择器 `.laolao-mode-switcher button` 取到 null，点星标打不开菜单，不能回退');
});

test('P1-N4 夜间「营地 / 手账」选中胶囊改用玫红夜间高亮，不再是刺眼白底', () => {
  const css = read('ui/injections/laolao-game-hud.css');
  const nightPill = css.split('\n').find(line => line.startsWith('#pinkie-study-desk[data-theme="night"] .pkg-seg button[aria-selected="true"]'));
  assert.ok(nightPill, '找不到夜间选中胶囊规则');
  assert.match(nightPill, /background:rgba\(240,103,159,\.24\)/);
  assert.match(nightPill, /color:#F59AC2/);
  assert.match(nightPill, /box-shadow:inset 0 0 0 1px rgba\(240,103,159,\.45\)/);
  assert.doesNotMatch(nightPill, /background:var\(--pkg-ink\);color:#1C1620/,
    '夜间不能再沿用白底黑字（与营地暗色不搭）');
});

test('P2-N1 1280×720 紧凑：小书缩小 + 营地/右栏间距收紧，且只在 max-height:760px 内生效', () => {
  const css = read('ui/injections/laolao-game-hud.css');
  // 默认版式（1440×900 视觉基线）保持原值。
  const baseBook = css.split('\n').find(line => line.startsWith('#pinkie-study-desk .pkg-entry__book{'));
  assert.ok(baseBook, '找不到 .pkg-entry__book 基础规则');
  assert.match(baseBook, /top:10px;right:12px;width:30px;height:40px/, '1440×900 默认小书尺寸不能改');
  // 紧凑规则必须放在 max-height:760px 的媒体查询里。
  const mediaStart = css.indexOf('@media (max-height:760px)');
  assert.ok(mediaStart !== -1, '缺少 @media (max-height:760px) 紧凑规则');
  const mediaBlock = css.slice(mediaStart);
  assert.match(mediaBlock, /#pinkie-study-desk \.pkg-entry__book\{top:6px;right:8px;width:22px;height:28px\}/,
    '紧凑下小书要缩到 22×28 并贴到右上角，避免压住「地图」');
  assert.match(mediaBlock, /#pinkie-study-desk \.view\.pkg-camp\{gap:12px;padding-block:14px 16px\}/,
    '紧凑下营地纵向间距收紧，给右栏今日列表腾高度');
  assert.match(mediaBlock, /#pinkie-study-desk \.pkg-camp__body\{gap:16px\}/);
  assert.match(mediaBlock, /#pinkie-study-desk \.pkg-side\{gap:10px\}/);
  // 紧凑规则里不许改横向 padding（否则会把 ≤640 卡片档的左右 padding 覆盖掉）。
  assert.doesNotMatch(mediaBlock, /\.view\.pkg-camp\{[^}]*padding:14px 22px/, '紧凑规则不要用横向 padding，交给容器查询');
});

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

test('P1-N4 夜间空心星描边提到 #6F617D，实心星不变', () => {
  const css = read('ui/injections/laolao-desk-kit.css');
  const hollowNight = css.split('\n').find(line => line.includes('.pk-star:not([data-s])') && line.includes('--ss:#6F617D'));
  assert.ok(hollowNight, '缺少夜间空心星 --ss:#6F617D 规则');
  assert.match(hollowNight, /:is\(#pinkie-study-desk\[data-theme="night"\],html\[data-pinkie-night\]\) \.pk-ink/);
  // 实心 / 半颗 / 金色星的描边来源不变。
  const base = css.split('\n').find(line => line.startsWith('.pk-star{'));
  assert.match(base, /--ss:var\(--pk-rule-2\)/, '基础空心星仍走 --pk-rule-2');
  for (const state of ['half', 'full', 'gold']) {
    const line = css.split('\n').find(l => l.startsWith(`.pk-star[data-s="${state}"]{`));
    assert.ok(line, `找不到 .pk-star[data-s="${state}"] 规则`);
    assert.doesNotMatch(line, /#6F617D/, `${state} 星的描边不能被夜间空心星规则改掉`);
  }
});

test('P2-N1 夜间未来周格 opacity 提到 .68，白天仍是 .4', () => {
  const css = read('ui/injections/laolao-desk-reward.css');
  const day = css.split('\n').find(line => line === '#pinkie-study-desk .pk-week-cell[data-state="future"]{opacity:.4}');
  assert.ok(day, '白天未来周格 opacity 应保持 .4');
  const night = css.split('\n').find(line => line === '#pinkie-study-desk[data-theme="night"] .pk-week-cell[data-state="future"]{opacity:.68}');
  assert.ok(night, '缺少夜间未来周格 opacity:.68 规则');
});

test('P1-N5 工作台分屏：项目路径限宽、模型选择器保留可读最小宽度，不再挤成「H」', () => {
  const css = read('ui/injections/laolao-workbench.css');
  const model = css.split('\n').find(line => line === 'html[data-pinkie-wb="on"] .chat-composer-model-control { max-width: 150px; min-width: 76px; }');
  assert.ok(model, '开着工作台时模型选择器要保留 min-width:76px，模型名才不会缩成一个字母');
  const scope = css.split('\n').find(line => line.includes('html[data-pinkie-wb="on"][data-laolao-mode="project"] #laolao-project-scope'));
  assert.ok(scope, '缺少项目模式下 #laolao-project-scope 限宽规则');
  assert.match(scope, /max-width: 84px/);
  assert.match(scope, /overflow: hidden/);
  assert.match(scope, /text-overflow: ellipsis/);
  assert.match(scope, /white-space: nowrap/);
  // 限制项目路径不应依赖新增 !important。
  assert.doesNotMatch(scope, /!important/, '项目路径限宽不要用 !important');
});

test('P2-N5 Metre 引擎菜单滚动区补 padding-bottom，最后一项不再被底部渐变裁半', () => {
  const css = read('ui/injections/laolao-metre-engine.css');
  const body = css.split('\n').find(line => line.startsWith('.pk-eng-menu__body {'));
  assert.ok(body, '找不到 .pk-eng-menu__body 规则');
  assert.match(body, /padding-bottom: 10px;/, '滚动区底部要留 10px，最后一项才有呼吸空间');
});

test('P2-N8 白板缩放提示按平台显示 ⌘ / Ctrl', () => {
  const js = read('ui/injections/laolao-whiteboard.js');
  const hint = js.split('\n').find(line => line.includes('const hint = () =>'));
  assert.ok(hint, '找不到白板 hint() 定义');
  assert.match(hint, /const zoomKey = \/Mac\|iPhone\|iPad\/i\.test\(navigator\.platform \|\| navigator\.userAgent \|\| ''\) \? '⌘' : 'Ctrl';/,
    '应按 navigator.platform / userAgent 判断 macOS 并选 ⌘');
  assert.match(hint, /' · ' \+ zoomKey \+ ' \+ 滚轮缩放'/);
  assert.doesNotMatch(js, /' · Ctrl \+ 滚轮缩放'/, '不能再硬编码 Ctrl');
});

test('本波 7 个注入文件的行数与 !important 计数与基线/例外一致（棘轮）', () => {
  const files = [
    'ui/injections/laolao-study-desk.js',
    'ui/injections/laolao-game-hud.css',
    'ui/injections/laolao-desk-kit.css',
    'ui/injections/laolao-desk-reward.css',
    'ui/injections/laolao-workbench.css',
    'ui/injections/laolao-metre-engine.css',
    'ui/injections/laolao-whiteboard.js',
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
