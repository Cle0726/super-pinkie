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
              out.push({selector: rule.selectorText, text: rule.cssText, at, important: Array.from(rule.style).filter(key => rule.style.getPropertyPriority(key) === 'important')});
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
