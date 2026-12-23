// W13（K5-2 真机走查）：Metre 选中外部引擎时，底栏模型按钮和下拉列表直接显示原始配置 ID
// （`mm/aws-quick/claude-opus-4-6-20260514`，被截成 `mm/aws-quick/claude-opus-…`）。
// 修法：复用 window.Pinkie.modelNameUtil.joinVersionDigits 的既有规则，去掉 provider 前缀
// 和日期尾巴、把版本号连字符转点号、美化大小写；**只改显示，发给后端的 modelId 一个字不动**。
//
// 在真实构建的 Control UI 中启动原生 modelNameUtil，再加载仍保留的引擎上游显示函数。
// 不连网关，显示名不等于原始 ID。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {metrePage} from './helpers/metre-page.mjs';
import {fileURLToPath} from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = name => fs.readFileSync(path.join(root, 'ui', 'injections', name), 'utf8');

async function loadEngine(t) {
  const page = await metrePage(t, () => !!window.Pinkie?.modelNameUtil);
  // Both scripts remain Product-owned. Exercise their actual consumer of the
  // native model-name registry, not a second implementation in the fixture.
  await page.addScriptTag({content: read('laolao-metre-engine-upstream.js')});
  await page.addScriptTag({content: read('laolao-metre-engine.js')});
  return slug => page.evaluate(value => window.Pinkie.metreEngineUpstream.modelLabel(value), slug);
}

test('外部引擎的原始配置 ID 显示成好看的名字：去掉 provider 前缀、日期尾巴，版本号连字符转点号', async t => {
  const label = await loadEngine(t);
  // 协调者在 K5-2 真机截图里抓到的就是这一条。
  assert.equal(await label('mm/aws-quick/claude-opus-4-6-20260514'), 'Claude Opus 4.6');
  assert.equal(await label('mm/aws-quick/claude-sonnet-4-5'), 'Claude Sonnet 4.5');
  assert.equal(await label('mm/gemini-3.8-flash'), 'Gemini 3.8 Flash');
  assert.equal(await label('gw/aws-quick/gpt-5-5'), 'GPT 5.5');
});

test('没有 provider 前缀和日期的普通 slug 也照同一套规则美化', async t => {
  const label = await loadEngine(t);
  assert.equal(await label('claude-opus-5-5'), 'Claude Opus 5.5');
  assert.equal(await label('gpt-oss-120b-medium'), 'GPT OSS 120b Medium');
  assert.equal(await label('gemini-4-argon'), 'Gemini 4 Argon');
});

test('空值不炸，也不编造名字', async t => {
  const label = await loadEngine(t);
  assert.equal(await label(''), '');
  assert.equal(await label(null), '');
  assert.equal(await label(undefined), '');
});

test('显示名不再以 provider 前缀开头，也不再带原始日期尾巴', async t => {
  const label = await loadEngine(t);
  for (const slug of ['mm/aws-quick/claude-opus-4-6-20260514', 'gw/aws-quick/claude-opus-5-5', 'mm/gemini-3.8-flash']) {
    const shown = await label(slug);
    assert.ok(shown, `${slug} 应该有显示名`);
    assert.doesNotMatch(shown, /mm\/|gw\/|aws-quick/, `${slug} 的显示名不能带 provider 前缀：${shown}`);
    assert.doesNotMatch(shown, /\b20\d{6}\b/, `${slug} 的显示名不能带日期尾巴：${shown}`);
    assert.doesNotMatch(shown, /-/, `${slug} 的显示名不该再有连字符：${shown}`);
  }
});

test('发给后端的 modelId 保持原样：显示名只用在渲染，不写回 pref', () => {
  const js = read('laolao-metre-engine.js');
  // choose() 收到的 model 是 slug 本身；modelLabel 只出现在渲染模板里。
  assert.match(js, /choose\(\{engine: [^}]*model: model\.slug/, 'the menu item still chooses the raw slug');
  assert.doesNotMatch(js, /model:\s*modelLabel\(/, 'never send the pretty label back as the model id');
  assert.doesNotMatch(js, /p\.model\s*=\s*modelLabel\(/, 'never overwrite pref.model with the label');
});

test('底栏留白：滚动容器底部给最后一条消息留出空间，不和输入框上方的胶囊叠压', () => {
  const css = read('laolao-metre-engine.css');
  // 引擎台的滚动区自己要有底部的空间，别只靠外层 .chat-thread 的 --metre-run-space。
  assert.match(css, /\.pk-eng-col \{[^}]*padding: [^;]*40px/, 'the engine column keeps its bottom padding');
  // Metre 原生对话的底部留白跟着底栏高度走（--metre-run-space 由 laolao-run-status.js 按输入框实高算）。
  const skin = read('laolao-metre-skin.css');
  assert.match(skin, /\.chat-thread \{[^}]*padding-bottom: calc\(var\(--metre-run-space, \d+px\) \+ \d+px\)/,
    'Metre chat thread adds xtra clearance above the floating crew pill');
  assert.doesNotMatch(css, /\.pk-eng-scroll \{[^}]*padding-bottom:\s*0/);
});
