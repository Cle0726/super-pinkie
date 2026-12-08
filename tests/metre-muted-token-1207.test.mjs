// 12-07 21:32 协调者裁定（灰字对比度）：Metre 弱化色日 #77736B → #5E5A53、夜 #918D84 → #A4A097，
// 输入框占位字去掉叠的 opacity .85，直接用弱化色。不起浏览器：从 laolao-metre-skin.css 最后生效的日间 / 夜间两段变量里取色，
// 量 --metre-muted 在页面底、卡片底、侧栏底、悬停底、侧栏当前行底上的对比度（都要 ≥ 4.5:1），以及占位字规则不再带透明度。
// 反例写在测试里：换回旧弱化色，同一套计算必须量出 < 4.5（日间悬停底 4.03、侧栏底 4.10；占位字叠 .85 后卡片底 3.53）。
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {fileURLToPath} from 'node:url';

const skin = fs.readFileSync(fileURLToPath(new URL('../ui/injections/laolao-metre-skin.css', import.meta.url)), 'utf8');
const block = (head) => {
  const at = skin.indexOf(head);
  assert.ok(at >= 0, `皮肤里找不到变量段：${head}`);
  return skin.slice(at, skin.indexOf('}', at));
};
const BLOCKS = {
  day: block('html[data-laolao-mode="metre"]:not(#_m1):not(#_m2) {\n'),
  night: block('html[data-laolao-mode="metre"]:not(#_m1):not(#_m2)[data-pinkie-night],\n'),
};
const hexOf = (text, name) => {
  const m = text.match(new RegExp(`--metre-${name}:\\s*(#[0-9A-Fa-f]{6})`));
  assert.ok(m, `变量段里没有 --metre-${name}`);
  return m[1];
};
const SURFACES = ['bg', 'surface', 'side', 'hover', 'side-active'];
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const lum = (c) => c.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; })
  .reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
const over = (fg, bg, alpha) => fg.map((v, i) => alpha * v + (1 - alpha) * bg[i]);

// 弱化色（叠 alpha 后）在每种底上的对比度，低于 4.5 的列出来。
function low(theme, muted, alpha = 1) {
  const out = [];
  for (const on of SURFACES) {
    const bg = rgb(hexOf(BLOCKS[theme], on));
    const r = ratio(over(rgb(muted), bg, alpha), bg);
    if (r < 4.5) out.push(`${theme} ${muted}${alpha < 1 ? ` ×${alpha}` : ''} 在 --metre-${on} 上 ${r.toFixed(2)}:1`);
  }
  return out;
}

const PLACEHOLDER = 'html[data-laolao-mode="metre"]:not(#_m1):not(#_m2) .agent-chat__input textarea::placeholder {';
const placeholderRule = () => {
  const at = skin.indexOf(PLACEHOLDER);
  assert.ok(at >= 0, '皮肤里找不到输入框占位字规则');
  return skin.slice(at, skin.indexOf('}', at) + 1);
};

test('Metre 弱化色日 #5E5A53 / 夜 #A4A097，在页面 / 卡片 / 侧栏 / 悬停 / 当前行底上都 ≥ 4.5:1', () => {
  const muted = {day: hexOf(BLOCKS.day, 'muted'), night: hexOf(BLOCKS.night, 'muted')};
  assert.deepEqual(muted, {day: '#5E5A53', night: '#A4A097'});
  for (const theme of ['day', 'night']) assert.deepEqual(low(theme, muted[theme]), [], `${theme} 弱化色有底不到 4.5:1`);
});

test('Metre 输入框占位字直接用弱化色：不叠透明度、不加新的 !important', () => {
  const rule = placeholderRule();
  assert.match(rule, /color: var\(--metre-muted\) !important;/);
  assert.doesNotMatch(rule.replace(/\/\*[\s\S]*?\*\//g, ''), /opacity/, `占位字规则还叠着透明度：${rule}`);
  assert.equal((rule.match(/!important/g) || []).length, 1, '占位字规则只留原来那一个 !important');
  // 占位字在卡片底（输入框）和页面底上直接用弱化色，日夜都过 4.5
  for (const theme of ['day', 'night']) {
    const muted = rgb(hexOf(BLOCKS[theme], 'muted'));
    for (const on of ['surface', 'bg']) {
      const bg = rgb(hexOf(BLOCKS[theme], on));
      assert.ok(ratio(muted, bg) >= 4.5, `${theme} 占位字在 --metre-${on} 上 ${ratio(muted, bg).toFixed(2)}:1`);
    }
  }
});

test('反例：换回 12-07 前的弱化色（日 #77736B / 夜 #918D84、占位字叠 .85），同一套计算必须量出 < 4.5', () => {
  const day = low('day', '#77736B');
  for (const want of ['day #77736B 在 --metre-hover 上 4.03', 'day #77736B 在 --metre-side 上 4.10']) {
    assert.ok(day.some((l) => l.startsWith(want)), `反例里应有「${want}」，实际：${day.join('；')}`);
  }
  assert.ok(low('day', '#77736B', 0.85).some((l) => l.startsWith('day #77736B ×0.85 在 --metre-surface 上 3.53')), '日间旧占位字（叠 .85）在卡片底应只有 3.53');
  assert.ok(low('night', '#918D84', 0.85).some((l) => l.startsWith('night #918D84 ×0.85 在 --metre-surface 上 3.84')), '夜间旧占位字（叠 .85）在卡片底应只有 3.84');
  // 把占位字规则改回叠 .85，规则检查必须红
  const back = placeholderRule().replace('color: var(--metre-muted) !important;', 'color: var(--metre-muted) !important; opacity: 0.85 !important;');
  assert.match(back.replace(/\/\*[\s\S]*?\*\//g, ''), /opacity/);
});
