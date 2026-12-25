import assert from 'node:assert/strict';
import {controlStyles} from '../../tools/study-desk/control-assets.mjs';
import {launchRealBrowser} from '../visual/lib/real-harness.mjs';

// Read actual packaged CSSOM. Preserve shorthand declaration text (enumerating
// longhands would drop unresolved var() shorthand values) and enclosing at-rules.
let snapshot;
export function metreNativeRules() {
  snapshot ??= (async () => {
    const css = await controlStyles();
    const browser = await launchRealBrowser(process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium');
    try {
      const page = await browser.newPage();
      await page.route('**/*', route => route.abort());
      return await page.evaluate(css => {
        const sheet = new CSSStyleSheet();
        sheet.replaceSync(css);
        const out = [];
        const visit = (rules, at = []) => {
          for (const rule of rules) {
            if (rule.selectorText && rule.style) {
              out.push({selector: rule.selectorText, text: rule.cssText, at, decl: Object.fromEntries(Array.from(rule.style, key => [key, rule.style.getPropertyValue(key).trim()])), important: Array.from(rule.style).filter(key => rule.style.getPropertyPriority(key) === 'important')});
            } else if (rule.name && rule.cssText.startsWith('@keyframes')) {
              out.push({keyframe:rule.name,text:rule.cssText,at});
            } else if (rule.cssRules) {
              visit(rule.cssRules,[...at,rule.cssText.slice(0,rule.cssText.indexOf('{')).trim()]);
            }
          }
        };
        visit(sheet.cssRules);
        return out;
      }, css);
    } finally {await browser.close();}
  })();
  return snapshot;
}
export const metreRuleText = rule => rule.at.reduceRight((text,at)=>`${at} { ${text} }`,rule.text);

let pins;
export function metrePinsRules() {
  return metreNativeRules().then(rules => rules.filter(rule => /\.pk-metre-pin/.test(rule.selector || '') && !(rule.selector || '').startsWith('html:where([data-pinkie-metre-interaction-native])')));
}
export function metrePinsCss() {
  pins ??= (async () => {
    const picked = await metrePinsRules();
    assert.ok(picked.length >= 10, 'native pin style coverage');
    const frames = (await metreNativeRules()).filter(rule => rule.keyframe === 'pk-metre-pin-flash');
    assert.equal(frames.length, 1);
    return [...picked,...frames].map(metreRuleText).join('\n');
  })();
  return pins;
}

// metre-keys.css is one contiguous owner in the packaged CSSOM: from the
// Metre key palette to the final overlay hide rule. Keep the original rule
// order, nested media rules and keyframes. Do not import unrelated native
// styles into isolated legacy-owner fixtures, where that would hide a
// counterexample or change the layout under test.
let keysRules;
export function metreKeysRules() {
  keysRules ??= metreNativeRules().then(rules => {
    const start = rules.findIndex(rule => Object.hasOwn(rule.decl || {}, '--mk-ink'));
    assert.ok(start >= 0, 'native Metre key palette is missing');
    const end = rules.findIndex((rule, i) => i > start &&
      /data-metre-board=["']?overlay/.test(rule.selector || '') &&
      rule.selector.includes('.pk-metre-cat--full') &&
      rule.decl?.visibility === 'hidden');
    assert.ok(end > start, 'native Metre overlay hide rule is missing');
    const picked = rules.slice(start, end + 1);
    assert.equal(rules.filter(rule => Object.hasOwn(rule.decl || {}, '--mk-ink')).length, 1);
    assert.equal(picked.filter(rule => rule.keyframe === 'pk-mk-beat').length, 1);
    assert.ok(picked.some(rule => rule.selector?.includes('.pk-bs__pop') && rule.decl?.position === 'fixed'));
    return picked;
  });
  return keysRules;
}
export const metreKeysCss = () => metreKeysRules().then(rules => rules.map(metreRuleText).join('\n'));
