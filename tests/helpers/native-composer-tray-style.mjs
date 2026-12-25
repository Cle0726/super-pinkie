import assert from 'node:assert/strict';
import {controlStyles} from '../../tools/study-desk/control-assets.mjs';
import {launchRealBrowser} from '../visual/lib/real-harness.mjs';
import {selectorKey} from './native-skin-style.mjs';

// Select the actual compiled native composer-tray owner, including its keyframes
// and reduced-motion group. Keep isolated visual fixtures scoped to this owner,
// not every other control-ui skin (which has different cascade positions).
let snapshot;
export function nativeTrayRules() {
  snapshot ??= (async () => {
    const css = await controlStyles('.pinkie-tray-btn', '.pinkie-tray__more');
    const browser = await launchRealBrowser(process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium');
    try {
      const page = await browser.newPage();
      const rules = await page.evaluate(css => {
        const sheet = new CSSStyleSheet();
        sheet.replaceSync(css);
        const all = Array.from(sheet.cssRules);
        const first = all.findIndex(rule => rule.selectorText?.includes('data-pinkie-tray') && rule.selectorText.includes('.agent-chat__attach-menu') && rule.style?.getPropertyValue('display') === 'none');
        const last = all.findIndex((rule, i) => i > first && rule.conditionText === '(prefers-reduced-motion: reduce)' && rule.cssText.includes('.pinkie-tray-btn'));
        if (first < 0 || last < first) throw Error('missing native composer-tray owner');
        return all.slice(first, last + 1).map(rule => ({
          selector: rule.selectorText,
          cssText: rule.cssText,
          display: rule.style?.getPropertyValue('display'),
          overflow: rule.style?.getPropertyValue('overflow'),
        }));
      }, css);
      assert.ok(rules.length > 20);
      return rules;
    } finally {await browser.close();}
  })();
  return snapshot;
}
export async function nativeTrayRule(selector) {
  const rules = (await nativeTrayRules()).filter(rule => rule.selector && selectorKey(rule.selector) === selectorKey(selector));
  assert.equal(rules.length, 1, selector);
  return rules[0];
}
export async function nativeTrayStyleText() {
  return (await nativeTrayRules()).map(rule => rule.cssText).join('\n');
}
