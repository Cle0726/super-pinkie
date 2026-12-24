// 「帮碧琪变好」弹窗三个按钮（__close / __equal-btn / __btn）夜间 hover：字对底 ≥ 4.5:1，边框对卡片和对键底都 ≥ 3:1。
// 复发点：dark 块 html[...] .x（0,2,1）压过 .x:hover（0,2,0），夜间 hover 边框一直是静止的 rgba(243,153,195,.28)，只有 1.79:1（B24b）。
// 反例：删掉夜间 :hover 变体 → 夜间边框必须 <3；日间 hover 规则原样不动。
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {controlStyles} from '../tools/study-desk/control-assets.mjs';
import {bootControlUi} from './helpers/control-ui-native.mjs';
const BUTTONS = ['__close', '__equal-btn', '__btn'];
const DARK_ENTRIES = ['html[data-theme-mode="dark"]', 'html[data-theme="dark"]', 'html[data-color-scheme="dark"]'];
const DAY_RULES = {
  __close: '.pinkie-feedback-modal__close:hover {\n  border-color: rgba(217, 81, 141, 0.56);\n  background: #fff0f7;\n}',
  '__equal-btn': '.pinkie-feedback-modal__equal-btn:hover {\n  border-color: rgba(217, 81, 141, 0.62);\n  background: #ffe9f3;\n  box-shadow: 0 3px 12px rgba(202, 91, 143, 0.14);\n}',
  __btn: '.pinkie-feedback-modal__btn:hover {\n  border-color: rgba(217, 81, 141, 0.56);\n  background: #fff0f7;\n}',
};
const DAY_BORDER = {__close: 'rgba(217, 81, 141, 0.56)', '__equal-btn': 'rgba(217, 81, 141, 0.62)', __btn: 'rgba(217, 81, 141, 0.56)'};
// The packed CSS may use minified selectors and alpha-hex colors; normalize those
// without weakening the old declaration and dark-selector assertions.
const DARK_SELECTOR = s => s.replace(/=dark\]/g, '="dark"]');
const rulesOf = css => [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(m => ({selectors:m[1].trim().split(',').map(x=>DARK_SELECTOR(x.trim())),body:m[2]}));
const declarations = body => body.replace(/rgba\((\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\)/gi, (_,r,g,b,a)=>'#'+[r,g,b,Math.round(Number(a)*255)].map(x=>Number(x).toString(16).padStart(2,'0')).join('')).replace(/\s+/g,'').replace(/;$/,'');
const isNightHover = rule => rule.selectors.some(selector => selector.startsWith('html[') && /\.pinkie-feedback-modal__(?:equal-btn|btn|close):hover$/.test(selector));

test('静态：内核实包日间三条 hover 声明原样；夜间 :hover 变体覆盖 3 种 dark 入口 × 3 个按钮，不用 !important', async () => {
  const css=await controlStyles('.pinkie-feedback-modal__close:hover');
  const rules=rulesOf(css);
  for (const [k, rule] of Object.entries(DAY_RULES)) {
    const selector='.pinkie-feedback-modal'+k+':hover';
    const actual=rules.find(item=>item.selectors.length===1 && item.selectors[0]===selector);
    assert.ok(actual, '内核包含日间 '+k+':hover');
    assert.equal(declarations(actual.body),declarations(rule.slice(rule.indexOf('{')+1,rule.lastIndexOf('}'))),'日间 '+k+':hover 声明原样未动');
  }
  const night=rules.filter(isNightHover);
  assert.ok(night.length,'找到内核夜间 :hover 变体');
  for (const entry of DARK_ENTRIES) {
    for (const b of BUTTONS) assert.ok(night.some(rule=>rule.selectors.includes(entry+' .pinkie-feedback-modal'+b+':hover')),'夜间变体含 '+entry+' '+b);
  }
  assert.ok(night.every(rule=>!rule.body.includes('!important')));
});

async function launch(t) {
  const {playwright} = await import('../tools/study-desk/harness.mjs');
  let lib;
  try { lib = playwright(); } catch { t.skip('Playwright is not installed here'); return null; }
  const engine = process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium';
  try { return await lib[engine].launch({headless: true, ...(engine === 'chromium' && process.env.PINKIE_UI_CHANNEL ? {channel: process.env.PINKIE_UI_CHANNEL} : {})}); }
  catch (error) { t.skip('no browser: ' + error.message.split('\n')[0]); return null; }
}

const STUB = `window.__laolaoSidebar = {gwRequest: async (m) => m === 'pinkie.feedback.preview'
  ? {ok: true, count: 0, items: [], sample: {mode: 'chat'}}
  : {ok: true, isRelease: false, asked: true, consent: false, queueCount: 0}};`;

// equal-btn 带 transition，关过渡的选择器（0,2,0）要压过 .pinkie-feedback-modal__equal-btn（0,1,0），否则量到的是过渡中途的值。
const page = (attrs) => `<!doctype html><html ${attrs}><head><meta charset="utf-8">
<style>.pinkie-feedback-modal-backdrop [class]{transition:none}body{margin:0;min-height:100vh;background:${/dark/.test(attrs) ? '#1e1b20' : '#ffffff'}}</style>
<script>${STUB}</script></head><body></body></html>`;

// 边框分别对外侧（卡片）和内侧（键底叠在卡片上）算，取较差的一侧；字叠在键底上算。
const MEASURE = (sel) => {
  const parse = (s) => { const v = (s.match(/[\d.]+/g) || []).map(Number); return {r: v[0], g: v[1], b: v[2], a: v.length > 3 ? v[3] : 1}; };
  const over = (t, u) => ({r: t.r * t.a + u.r * (1 - t.a), g: t.g * t.a + u.g * (1 - t.a), b: t.b * t.a + u.b * (1 - t.a), a: 1});
  const lum = (c) => [c.r, c.g, c.b].map((x) => x / 255).map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)).reduce((s, x, i) => s + x * [0.2126, 0.7152, 0.0722][i], 0);
  const ratio = (x, y) => { const [hi, lo] = [lum(x), lum(y)].sort((p, q) => q - p); return (hi + 0.05) / (lo + 0.05); };
  const el = document.querySelector(sel);
  const layers = [];
  for (let n = el.parentElement; n; n = n.parentElement) layers.push(getComputedStyle(n).backgroundColor);
  const card = layers.reverse().map(parse).reduce((acc, c) => (c.a > 0 ? over(c, acc) : acc), {r: 255, g: 255, b: 255, a: 1});
  const cs = getComputedStyle(el);
  const inner = over(parse(cs.backgroundColor), card);
  const edge = parse(cs.borderTopColor);
  const outside = ratio(over(edge, card), card);
  const inside = ratio(over(edge, inner), inner);
  const r2 = (x) => +x.toFixed(2);
  return {border: cs.borderTopColor, text: r2(ratio(over(parse(cs.color), inner), inner)), outside: r2(outside), inside: r2(inside), edge: r2(Math.min(outside, inside))};
};

const CASES = [
  ['onboarding', 'showOnboardingModal', '__close'],
  ['onboarding', 'showOnboardingModal', '__equal-btn'],
  ['preview', 'openPreview', '__close'],
  ['preview', 'openPreview', '__btn'],
];
const THEMES = {day: 'data-theme-mode="light"', night: 'data-theme-mode="dark" data-pinkie-night=""'};

async function hovered(browser, attrs, open, btn, negative = false) {
  const sel = `.pinkie-feedback-modal${btn}`;
  const tab = await browser.newPage({viewport: {width: 900, height: 700}});
  try {
    const url = 'http://feedback-hover-fixture.invalid/';
    await tab.route('**/*', route => route.request().isNavigationRequest() && route.request().url() === url ? route.fulfill({contentType:'text/html',body:page(attrs)}) : route.abort());
    await tab.goto(url);
    await bootControlUi(tab, () => !!window[Symbol.for("cle-core.feedback.boot")]);
    // The negative control now strips only the actual packed native dark hover
    // rule (not an external injection); keep all other CSS and real boot.
    if(negative){
      const proof=await tab.evaluate(()=>{
        let removed=0;
        const day=[];
        for(const sheet of document.styleSheets){
          const rules=sheet.cssRules;
          for(let i=rules.length-1;i>=0;i--){
            const rule=rules[i], selector=rule.selectorText||'';
            if(/^\.pinkie-feedback-modal__(?:equal-btn|btn|close):hover$/.test(selector)) day.push(selector);
            if(selector.split(',').some(s=>s.trim().startsWith('html[')&&/\.pinkie-feedback-modal__(?:equal-btn|btn|close):hover$/.test(s.trim()))){
              sheet.deleteRule(i);removed++;
            }
          }
        }
        return {removed,day};
      });
      assert.ok(proof.removed>0,'反例确实删除实包夜间 hover');
      assert.deepEqual([...new Set(proof.day)].sort(),BUTTONS.map(b=>'.pinkie-feedback-modal'+b+':hover').sort(),'反例保留三条日间规则');
    }
    await tab.evaluate((fn) => window[Symbol.for("cle-core.feedback.boot")][fn](), open);
    await tab.waitForSelector(sel);
    await tab.hover(sel);
    return await tab.evaluate(MEASURE, sel);
  } finally { await tab.close(); }
}

test('真浏览器：夜间两个弹窗三个按钮 hover 字 ≥ 4.5:1、边框 ≥ 3:1；日间 hover 边框仍是原值', {timeout: 90_000}, async (t) => {
  const browser = await launch(t); if (!browser) return;
  try {
    for (const [theme, attrs] of Object.entries(THEMES)) {
      for (const [modal, open, btn] of CASES) {
        const r = await hovered(browser, attrs, open, btn);
        t.diagnostic(`${theme} ${modal} ${btn}:hover ${JSON.stringify(r)}`);
        if (theme === 'day') { assert.equal(r.border, DAY_BORDER[btn], `日间 ${modal} ${btn} hover 边框没动`); continue; }
        assert.ok(r.text >= 4.5, `${modal} ${btn} 夜间 hover 字对底 ${r.text}`);
        assert.ok(r.edge >= 3, `${modal} ${btn} 夜间 hover 边框 ${r.border}：外 ${r.outside} / 内 ${r.inside}`);
      }
    }
  } finally { await browser.close(); }
});

test('真浏览器反例：删掉夜间 :hover 变体 → 夜间边框 <3:1', {timeout: 90_000}, async (t) => {
  const browser = await launch(t); if (!browser) return;
  try {
    for (const [modal, open, btn] of CASES) {
      const r = await hovered(browser, THEMES.night, open, btn, true);
      t.diagnostic(`删掉夜间变体 ${modal} ${btn} ${JSON.stringify(r)}`);
      assert.ok(r.edge < 3, `反例下 ${modal} ${btn} 应 <3，实际 ${r.edge}`);
    }
  } finally { await browser.close(); }
});
