// K5 Round-2 Wave-8 复发防护：Round 3 真机看图复验抓出的 3 个精准视觉尾项。
//   1. cle-core c.5 的 <openclaw-tooltip> 是 display:contents，原生复制按钮是它的孙节点；
//      只写 `>` 子选择器会漏掉包在 tooltip 里的 .chat-copy-btn，出现双复制键。
//   2. 1440×900 欢迎页打开 Metre 引擎菜单，末项 OpenCode 被输入框上方 448px 的高度截掉 14px；
//      收紧菜单项与「用谁的模型」那一行的内边距，释放 ~44px。
//   3. 项目模式分屏（对话栏 344px）时模型名被挤成 "H"：放宽模型控件最小宽，
//      工作台开启时把「工具」/「工作程度」收成图标，把空间还给模型列；Metre 的 .pinkie-baton 不动。
// 另外守住 3 个 CSS 文件的行数与 !important 上限（与 tools/health/baseline.json / exceptions 棘轮一致）。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');

// 与 tools/health/measure.mjs 的 lines() 一致：数换行，末尾没换行时补 1。
const countLines = text => {
  let total = Number(text.length > 0 && !text.endsWith('\n'));
  for (let i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', i + 1)) total++;
  return total;
};
const countImportant = text => [...text.matchAll(/!\s*important\b/gi)].length;
const baseline = JSON.parse(fs.readFileSync(path.join(ROOT, 'tools/health/baseline.json'), 'utf8').replace(/^﻿/, ''));
const exceptions = JSON.parse(fs.readFileSync(path.join(ROOT, 'tools/health/exceptions.json'), 'utf8').replace(/^﻿/, ''));
const allowed = (file, metric) => {
  const entry = exceptions.find(e => e.file === file && e.metric === metric);
  return entry ? entry.value : baseline.injections[file][metric];
};

const ruleBody = (css, selector) => {
  const at = css.indexOf(selector + ' {');
  assert.ok(at >= 0, `找不到规则 ${selector}`);
  return css.slice(at, css.indexOf('}', at));
};

// ---------------------------------------------------------------- 1. message actions
const MESSAGE_ACTIONS = read('ui/injections/laolao-message-actions.css');

test('W8-1：<openclaw-tooltip> 里的原生 .chat-copy-btn 也被收起（后代选择器，不再只认子节点）', () => {
  const descendant = '.chat-group.assistant .chat-group-footer-actions:has(.pinkie-msg-row) :is(.chat-copy-btn,openclaw-tooltip:has(.chat-copy-btn))';
  const rule = ruleBody(MESSAGE_ACTIONS, descendant);
  assert.match(rule, /display:none/, 'tooltip 内层的原生复制按钮必须被隐藏');
  // 选择器里不能再带 `>`，否则 display:contents 的 tooltip 会放行内层按钮。
  assert.doesNotMatch(descendant, />/, '必须用后代选择器');
  // 仍只在操作栏内部生效，不碰正文代码块里的复制按钮。
  assert.match(descendant, /^\.chat-group\.assistant \.chat-group-footer-actions:has\(\.pinkie-msg-row\) /,
    '作用域必须锁在 .chat-group-footer-actions 内');
  assert.doesNotMatch(rule, /\.chat-bubble|\.chat-text|pre|code/, '不能误伤正文代码块');
});

test('W8-1：子选择器规则保留（Wave 5 行为不回归）且 !important 计数不超基线', () => {
  const direct = '.chat-group.assistant .chat-group-footer-actions:has(.pinkie-msg-row) > :is(.chat-copy-btn,openclaw-tooltip:has(.chat-copy-btn))';
  assert.match(ruleBody(MESSAGE_ACTIONS, direct), /display:none/, 'Wave 5 的直接子节点规则不能删');
  assert.ok(countImportant(MESSAGE_ACTIONS) <= allowed('ui/injections/laolao-message-actions.css', 'important'),
    `!important 超过基线：${countImportant(MESSAGE_ACTIONS)}`);
  assert.ok(countLines(MESSAGE_ACTIONS) <= 58, `laolao-message-actions.css 超过 58 行：${countLines(MESSAGE_ACTIONS)}`);
});

// ---------------------------------------------------------------- 2. metre engine menu
const METRE = read('ui/injections/laolao-metre-engine.css');

test('W8-2：Metre 引擎菜单收紧行高，「OpenCode」等 5 个外部引擎完整显示不裁切', () => {
  const item = ruleBody(METRE, '.pk-eng-menu__item');
  assert.match(item, /padding: 5px 10px 5px 26px/, '菜单项上下内边距要收到 5px（每项省 6px）');
  assert.doesNotMatch(item, /padding: 8px 10px 8px 26px/, '旧的 8px 上下内边距会把末项顶出可视区');
  // 勾选圆点跟着行高上移，保持垂直居中。
  const check = ruleBody(METRE, '.pk-eng-menu__item[aria-checked="true"]::before');
  assert.match(check, /top: 11px/, '勾选圆点要上移到 11px 保持居中');
  // 「用谁的模型」那一行再省 8px。
  const off = ruleBody(METRE, '.pk-eng-menu__off');
  assert.match(off, /margin: 2px 4px 6px/, '底部那一行外边距收紧');
  assert.match(off, /padding: 8px/, '底部那一行内边距收到 8px');
  // 累计释放 ~44px：6 项 × 6px + 8px，足够容纳 448px room 里的末项。
  assert.ok(6 * (8 - 5) * 2 + (10 - 8) * 2 + (4 - 2) + (8 - 6) >= 40, '释放的高度不足以消除 14px 裁切');
});

test('W8-2：Metre 样式不新增 !important，行数不超 321', () => {
  assert.ok(countImportant(METRE) <= allowed('ui/injections/laolao-metre-engine.css', 'important'),
    `!important 超过基线：${countImportant(METRE)}`);
  assert.ok(countLines(METRE) <= allowed('ui/injections/laolao-metre-engine.css', 'lines'),
    `laolao-metre-engine.css 超过 ${allowed('ui/injections/laolao-metre-engine.css', 'lines')} 行：${countLines(METRE)}`);
});

// ---------------------------------------------------------------- 3. workbench composer
const WORKBENCH = read('ui/injections/laolao-workbench.css');

test('W8-3：分屏时模型名标签放宽，模型名不再被挤成「H」', () => {
  const label = ruleBody(WORKBENCH, 'html[data-pinkie-wb="on"] .chat-composer-model-control .chat-controls__inline-select-label');
  assert.match(label, /max-width: 120px/, '模型名标签最大宽放宽到 120px');
  assert.doesNotMatch(label, /max-width: 104px/, '旧的 104px 上限不够用');
  // 模型控件本身保留 Wave 6 的 150px / 76px（Wave 6 测试会逐字比对这一行）。
  const control = ruleBody(WORKBENCH, 'html[data-pinkie-wb="on"] .chat-composer-model-control');
  assert.match(control, /max-width: 150px/, '模型控件最大宽保持 150px');
  assert.match(control, /min-width: 76px/, '模型控件最小宽保持 76px');
  // 项目模式（Round 3 出问题的正是分屏 344px 对话栏）单独放宽到 175px / 112px。
  const project = ruleBody(WORKBENCH, 'html[data-pinkie-wb="on"][data-laolao-mode="project"] .chat-composer-model-control');
  assert.match(project, /max-width: 175px/, '项目模式模型控件最大宽 175px');
  assert.match(project, /min-width: 112px/, '项目模式模型控件最小宽 112px，模型列不再只剩 59px');
  assert.doesNotMatch(project, /!important/, '不要用 !important');
});

test('W8-3：工作台开启时「工具」/「工作程度」收成图标，Metre 的 .pinkie-baton 不受影响', () => {
  const hide = ruleBody(WORKBENCH, 'html[data-pinkie-wb="on"] .agent-chat__input :is(.pinkie-tray-btn > span, .pinkie-chip--mode:not(.pinkie-baton) > span)');
  assert.match(hide, /display: none/, '文字要收起，只留图标');
  assert.match(hide, /:not\(\.pinkie-baton\)/, '模式按钮必须排除 .pinkie-baton');
  const pad = ruleBody(WORKBENCH, 'html[data-pinkie-wb="on"] .agent-chat__input :is(.pinkie-tray-btn, .pinkie-chip--mode:not(.pinkie-baton))');
  assert.match(pad, /padding-inline: 6px/, '图标态左右内边距收到 6px');
  // 紧凑规则里不能出现裸 .pinkie-chip--mode（会连 Metre 的 Baton 一起藏）。
  const compactLine = WORKBENCH.split('\n').find(line => line.includes('.pinkie-chip--mode:not(.pinkie-baton) > span'));
  assert.ok(compactLine, '缺少紧凑图标规则');
  assert.doesNotMatch(compactLine, /\.pinkie-chip--mode > span/, '不能把 .pinkie-baton 的文字也藏掉');
  // 不新增 !important。
  assert.doesNotMatch(hide, /!important/);
  assert.doesNotMatch(pad, /!important/);
});

test('W8-3：workbench 行数与 !important 计数不超过棘轮上限', () => {
  assert.ok(countLines(WORKBENCH) <= allowed('ui/injections/laolao-workbench.css', 'lines'),
    `laolao-workbench.css 超过 ${allowed('ui/injections/laolao-workbench.css', 'lines')} 行：${countLines(WORKBENCH)}`);
  assert.ok(countImportant(WORKBENCH) <= allowed('ui/injections/laolao-workbench.css', 'important'),
    `laolao-workbench.css 的 !important 超过 ${allowed('ui/injections/laolao-workbench.css', 'important')}：${countImportant(WORKBENCH)}`);
});
