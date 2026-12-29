// B80：进阶调节弹层的夜间悬停对比度。UI 边框 ≥ 3:1，文字 ≥ 4.5:1。
// 复发点：夜间块只认 data-pinkie-night 和 data-theme-mode="dark"。
//         关闭钮静态是 .12 白底粉字，压在 hero 黄光晕上不到 4.5:1；悬停翻成白底，粉字只剩约 2:1。
//         重置钮边框 .2 透明，对页脚不到 3:1。
//         右栏入口夜间悬停 / 打开态只有日间那圈 #c88aa126 内描边，约 1.3:1。
// 反例：把这几处改回旧写法，夜间必须跌破阈值；日间值保持原样。
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {controlStyles} from '../tools/study-desk/control-assets.mjs';
import {launchRealBrowser} from './visual/lib/real-harness.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => fs.readFileSync(path.join(root, 'ui/injections', f), 'utf8');
const native = (await controlStyles('--pp-ink:', '.pinkie-power__reset')).replace(/\[data-(theme(?:-mode)?|color-scheme)=dark\]/g, '[data-$1="dark"]');
const firstPower = native.indexOf('#pinkie-power{--pp-ink:');
const lastPower = native.indexOf('#pinkie-update-v2{', firstPower);
assert.ok(firstPower >= 0 && lastPower > firstPower, 'native power settings stylesheet block');
const PS = native.slice(firstPower, lastPower);
// 内核改版后的面板（有轻量模式开关）颜色全走变量，没有 B80 的逐条补丁：只量对比度，旧写法的检查跳过。
const redesigned = PS.includes('.pinkie-power__switch');
const NIGHT = read('laolao-night.css');
const ENTRIES = ['html[data-pinkie-night]', 'html[data-theme-mode="dark"]', 'html[data-theme="dark"]', 'html[data-color-scheme="dark"]'];
const nightScope = ':is(html[data-pinkie-night],html[data-theme-mode="dark"],html[data-theme="dark"],html[data-color-scheme="dark"])';
const firstB80 = PS.indexOf(nightScope + ' #pinkie-power .pinkie-power__close{');
const entryEnd = PS.indexOf('html[data-pinkie-night][data-pinkie-power-open] #pinkie-power-entry{', firstB80);
assert.ok(redesigned || (firstB80 >= 0 && entryEnd > firstB80), 'exact B80 corrections in the native sheet');
const B80_BLOCK = redesigned ? '' : PS.slice(firstB80, PS.indexOf('}', entryEnd) + 1);
const RESET_DAY = '#pinkie-power .pinkie-power__reset{border:1.5px solid #b0648c;';
const RESET_DAY_OLD = '#pinkie-power .pinkie-power__reset{border:1.5px solid var(--pp-line);';
const undoDay = (css) => { assert.ok(css.includes(RESET_DAY), '找到日间重置钮描边'); return css.replace(RESET_DAY, RESET_DAY_OLD); };

test('静态：进阶调节夜间块每条规则都认 4 个入口；B80 新规则不用 !important', {skip: redesigned}, () => {
  const night = PS.slice(PS.indexOf(nightScope), PS.indexOf('#pinkie-power-entry{display:flex'));
  const rules = [...night.matchAll(/([^{}]+)\{[^}]*\}/g)].filter((m) => !m[1].includes('#pinkie-power-entry'));
  assert.ok(rules.length >= 14, `夜间块规则数 ${rules.length}`);
  for (const [, sel] of rules) for (const e of ENTRIES) assert.ok(sel.includes(e), `${sel.trim().split('\n')[0]} 缺 ${e}`);
  const block = B80_BLOCK;
  assert.ok(block, '找到 B80 夜间块');
  assert.doesNotMatch(block, /!important/);
  for (const sel of ['__close{', '__close:hover{', '__reset{', '__reset:hover{', '#pinkie-power-entry:hover{', '[data-pinkie-power-open] #pinkie-power-entry{']) {
    assert.ok(block.includes(sel), `B80 块含 ${sel}`);
  }
});

async function launch() {
  return launchRealBrowser(process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium');
}

const isDark = (attrs) => /dark|night/.test(attrs);
const shell = (css, attrs, body) => `<!doctype html><html ${attrs}><head><meta charset="utf-8">
<style>${css}</style><style>*,*::before,*::after{transition:none!important;animation:none!important}
body{margin:0;background:${isDark(attrs) ? '#1a1320' : '#ffffff'}}</style></head><body>${body}</body></html>`;

const powerPage = (css, attrs) => shell(css, attrs, `<style>#pinkie-power{position:static!important;display:block!important}</style>
<div id="pinkie-power"><section class="pinkie-power__sheet">
<header class="pinkie-power__hero"><div class="pinkie-power__hero-copy"><h2 class="pinkie-power__title">进阶调节</h2></div>
<button type="button" class="pinkie-power__close" data-k="close">×</button></header>
<footer class="pinkie-power__foot"><div class="pinkie-power__actions"><button type="button" class="pinkie-power__reset" data-k="reset">恢复默认</button></div></footer>
</section></div>
<div class="chat-workbench"><aside class="chat-workspace-rail chat-workspace-rail--collapsed" data-k="rail">
<button type="button" id="pinkie-power-entry" data-k="entry"><span>进阶调节</span></button></aside></div>`);

// 逐层叠背景：每层渐变的不透明色标各算一支，半透明色标（光晕）叠与不叠都算进候选，取最差。
// 文字：字色对自身底；边框 / 内描边：线色分别对外侧（父层）和内侧（自身底）算，取较差。
const MEASURE = ([k, kind]) => {
  const parse = (s) => { const m = /rgba?\(([^)]+)\)/.exec(s || ''); if (!m) return null; const v = m[1].split(/[\s,/]+/).filter(Boolean).map(Number); return {r: v[0], g: v[1], b: v[2], a: v.length > 3 ? v[3] : 1}; };
  const over = (t, u) => ({r: t.r * t.a + u.r * (1 - t.a), g: t.g * t.a + u.g * (1 - t.a), b: t.b * t.a + u.b * (1 - t.a), a: 1});
  const lum = (c) => [c.r, c.g, c.b].map((x) => x / 255).map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)).reduce((s, x, i) => s + x * [0.2126, 0.7152, 0.0722][i], 0);
  const ratio = (x, y) => { const [hi, lo] = [lum(x), lum(y)].sort((p, q) => q - p); return (hi + 0.05) / (lo + 0.05); };
  const paint = (el, under) => {
    const cs = getComputedStyle(el);
    const stops = (cs.backgroundImage.match(/rgba?\([^)]+\)/g) || []).map(parse).filter((c) => c.a > 0);
    const solid = stops.filter((c) => c.a >= 1);
    const glow = stops.filter((c) => c.a < 1);
    const bg = parse(cs.backgroundColor);
    let out = solid.length ? solid.map((c) => ({...c})) : (bg && bg.a > 0 ? under.map((g) => over(bg, g)) : under);
    return out.flatMap((g) => [g, ...glow.map((c) => over(c, g))]);
  };
  const el = document.querySelector(`[data-k="${k}"]`);
  const chain = [];
  for (let n = el.parentElement; n && n.nodeType === 1; n = n.parentElement) chain.unshift(n);
  const outside = chain.reduce((acc, n) => paint(n, acc), [{r: 255, g: 255, b: 255, a: 1}]);
  const inside = paint(el, outside);
  const cs = getComputedStyle(el);
  const fgText = kind === 'text' ? cs.color : kind === 'border' ? cs.borderTopColor : cs.boxShadow;
  const fg = parse(fgText);
  if (!fg || fg.a === 0) return {k, kind, fg: fgText, bg: cs.backgroundColor, ratio: 1};
  const sides = kind === 'text' ? inside : [...outside, ...inside];
  return {k, kind, fg: fgText, bg: cs.backgroundColor, ratio: +Math.min(...sides.map((g) => ratio(over(fg, g), g))).toFixed(2)};
};

async function measure(browser, html, probes) {
  const tab = await browser.newPage({viewport: {width: 900, height: 700}});
  try {
    await tab.setContent(html);
    const rows = {};
    for (const [k, kind, hover] of probes) {
      if (hover) await tab.hover(`[data-k="${k}"]`); else await tab.mouse.move(895, 695);
      rows[`${k}${hover ? ':hover' : ''}${kind === 'text' && k === 'reset' ? ':text' : ''}`] = await tab.evaluate(MEASURE, [k, kind]);
    }
    return rows;
  } finally { await tab.close(); }
}

const THEMES = {
  day: 'data-theme-mode="light"',
  night: 'data-theme-mode="dark" data-pinkie-night=""',
  'night-flag-only': 'data-pinkie-night=""',
  'theme-attr-only': 'data-theme="dark"',
  'color-scheme-only': 'data-color-scheme="dark"',
};
// 右栏夜间底来自 laolao-night.css，它只认 data-pinkie-night。
const RAIL_NIGHTS = ['night', 'night-flag-only'];

const POWER_PROBES = [['close', 'text'], ['close', 'text', true], ['reset', 'border'], ['reset', 'border', true], ['reset', 'text']];
const ENTRY_PROBES = [['entry', 'shadow', true]];
const NEED = {text: 4.5, border: 3, shadow: 3};
const brief = (rows) => Object.fromEntries(Object.entries(rows).map(([k, r]) => [k, r.ratio]));

test('真浏览器：进阶调节在 4 个夜间入口下悬停 / 选中都达标，日间值不变', {timeout: 180_000}, async (t) => {
  const browser = await launch(t); if (!browser) return;
  try {
    for (const [theme, attrs] of Object.entries(THEMES)) {
      const ps = await measure(browser, powerPage(PS, attrs), POWER_PROBES);
      t.diagnostic(`${theme} ${JSON.stringify(brief(ps))}`);
      if (theme === 'day') {
        if (!redesigned) assert.equal(ps['close:hover'].bg, 'rgb(255, 255, 255)', '日间关闭钮悬停仍是白底');
        assert.ok(ps.reset.ratio >= 3, `day 重置钮静息边框 ${ps.reset.fg}：${ps.reset.ratio}`);
        assert.ok(ps['reset:hover'].ratio >= 3, `day 重置钮悬停边框 ${ps['reset:hover'].fg}：${ps['reset:hover'].ratio}`);
        continue;
      }
      for (const [k, r] of Object.entries(ps)) assert.ok(r.ratio >= NEED[r.kind], `${theme} ${k} ${r.kind} ${r.fg}：${r.ratio}`);
      assert.notEqual(ps.close.bg, ps['close:hover'].bg, `${theme} 关闭钮悬停与静止要有层次差`);
    }
    for (const theme of RAIL_NIGHTS) {
      const en = await measure(browser, powerPage(NIGHT + '\n' + PS, THEMES[theme]), ENTRY_PROBES);
      const open = await measure(browser, powerPage(NIGHT + '\n' + PS, THEMES[theme] + ' data-pinkie-power-open=""'), [['entry', 'shadow']]);
      t.diagnostic(`${theme} entry hover ${JSON.stringify(en['entry:hover'])} open ${JSON.stringify(open.entry)}`);
      assert.ok(en['entry:hover'].ratio >= 3, `${theme} 入口悬停内描边 ${en['entry:hover'].fg}：${en['entry:hover'].ratio}`);
      assert.ok(open.entry.ratio >= 3, `${theme} 入口打开态内描边 ${open.entry.fg}：${open.entry.ratio}`);
    }
  } finally { await browser.close(); }
});

test('真浏览器反例：改回旧写法 → 夜间跌破阈值', {timeout: 90_000, skip: redesigned}, async (t) => {
  const browser = await launch(t); if (!browser) return;
  try {
    const psOld = undoDay(PS.replace(B80_BLOCK, ''));
    assert.notEqual(psOld, PS);
    const day = await measure(browser, powerPage(undoDay(PS), THEMES.day), [['reset', 'border']]);
    t.diagnostic(`反例 day ${JSON.stringify(brief(day))}`);
    assert.ok(day.reset.ratio < 3, `反例 day 重置钮边框应 <3，实际 ${day.reset.ratio}`);
    for (const theme of RAIL_NIGHTS) {
      const ps = await measure(browser, powerPage(psOld, THEMES[theme]), [['close', 'text'], ['close', 'text', true], ['reset', 'border']]);
      const en = await measure(browser, powerPage(NIGHT + '\n' + psOld, THEMES[theme]), ENTRY_PROBES);
      t.diagnostic(`反例 ${theme} ${JSON.stringify(brief({...ps, ...en}))}`);
      assert.ok(ps.close.ratio < 4.5, `反例 ${theme} 关闭钮静态应 <4.5，实际 ${ps.close.ratio}`);
      assert.ok(ps['close:hover'].ratio < 4.5, `反例 ${theme} 关闭钮悬停应 <4.5，实际 ${ps['close:hover'].ratio}`);
      assert.ok(ps.reset.ratio < 3, `反例 ${theme} 重置钮边框应 <3，实际 ${ps.reset.ratio}`);
      assert.ok(en['entry:hover'].ratio < 3, `反例 ${theme} 入口悬停应 <3，实际 ${en['entry:hover'].ratio}`);
    }
    const psTwo = undoDay(PS).replaceAll('html[data-theme="dark"]', 'html[data-x-theme="dark"]');
    const two = await measure(browser, powerPage(psTwo, THEMES['theme-attr-only']), [['reset', 'border']]);
    assert.ok(two.reset.ratio < 3, `反例 夜间块不认 data-theme 时重置钮边框应 <3，实际 ${two.reset.ratio}`);
  } finally { await browser.close(); }
});
