// B11 走查第 20 项：设置页状态字 `.pinkie-user-settings__status`（默认 / busy）日间对设置卡底色 ≥ 4.5:1。
// 复发点：默认色 #54846e 落卡片底 4.18、busy #947248 落卡片底 4.30，微信块 soft 底上更低（3.84 / 3.96）。
// 修法在 laolao-settings-user.css 原规则上就地换色，不加 !important、不加行；夜间 laolao-night.css 已达标不动。
// 反例：换回旧色，卡片底与 soft 底都必须 <4.5。
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {settingsRoot, settingsRule} from './helpers/settings-native-css.mjs';

const baseRule = await settingsRule(`${settingsRoot} .pinkie-user-settings__status`, 'color');
const busyRule = await settingsRule(`${settingsRoot} .pinkie-user-settings__status[data-state="busy"]`, 'color');
const errorRule = await settingsRule(`${settingsRoot} .pinkie-user-settings__status[data-state="error"]`, 'color');
const dayVars = (await settingsRule(settingsRoot, '--pinkie-settings-card')).decl;
const WHITE = [255, 255, 255];

const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const lin = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
const lum = ([r, g, b]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
const ratio = (x, y) => { const [hi, lo] = [lum(x), lum(y)].sort((p, q) => q - p); return +((hi + 0.05) / (lo + 0.05)).toFixed(2); };

// 日间变量取文件里第一次出现（:16-17 日间块；夜间块在后面）；半透明底按白底合成。
function dayBg(name) {
  const value = dayVars[`--pinkie-settings-${name}`];
  assert.ok(value, `找到 --pinkie-settings-${name}`);
  if (/^#[0-9a-f]{6}$/i.test(value)) return hex(value);
  const m = value.match(/^rgba\(([^)]*)\)$/);
  assert.ok(m, `parse --pinkie-settings-${name}`);
  const [r, g, b, a] = m[1].split(',').map(Number);
  return [r, g, b].map((v, i) => v * a + WHITE[i] * (1 - a));
}
const BGS = {white: WHITE, card: dayBg('card'), soft: dayBg('soft'), hover: dayBg('hover')};
function colorOf(rule) {
  const color = rule.decl.color;
  const rgb = color.match(/^rgb\((\d+),\s*(\d+),\s*(\d+)\)$/);
  assert.ok(rgb, `native opaque sRGB color ${rule.selector}: ${color}`);
  return rgb.slice(1).map(Number);
}

test('静态：默认 / busy / error 三条状态字规则都在，不用 !important', () => {
  for (const rule of [baseRule, busyRule, errorRule]) {
    colorOf(rule);
    assert.equal(rule.important.includes('color'), false);
  }
});

test('日间：默认、busy、error 状态字对白 / 卡片 / soft / hover 底都 ≥ 4.5', () => {
  for (const [label, rule] of [['默认', baseRule], ['busy', busyRule], ['error', errorRule]]) {
    const color = colorOf(rule);
    for (const [bg, rgb] of Object.entries(BGS)) {
      const r = ratio(color, rgb);
      assert.ok(r >= 4.5, `${label} ${rule.decl.color} 对 ${bg} 仅 ${r}`);
    }
  }
});

test('反例：换回旧色 #54846e / #947248，卡片底与 soft 底都 <4.5', () => {
  for (const old of ['#54846e', '#947248']) {
    assert.ok(ratio(hex(old), BGS.card) < 4.5, `${old} 对 card ${ratio(hex(old), BGS.card)}`);
    assert.ok(ratio(hex(old), BGS.soft) < 4.5, `${old} 对 soft ${ratio(hex(old), BGS.soft)}`);
  }
});
