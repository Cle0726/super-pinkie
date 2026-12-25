import assert from 'node:assert/strict';
import {controlStyles} from '../../tools/study-desk/control-assets.mjs';
import {launchRealBrowser} from '../visual/lib/real-harness.mjs';
import {selectorKey} from './native-skin-style.mjs';

// Read the message-action owner's contiguous compiled rules via CSSOM. Other
// native skin owners have their own message-action overrides, which must not
// accidentally replace the owner's baseline rules in isolated regressions.
let snapshot;
export function messageActionRules() {
  snapshot ??= (async () => {
    const css = await controlStyles('.pinkie-msg-row', '.pinkie-fail__raw');
    const browser = await launchRealBrowser(process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium');
    try {
      const page = await browser.newPage();
      const rules = await page.evaluate(css => {
        const sheet = new CSSStyleSheet();
        sheet.replaceSync(css);
        const all = Array.from(sheet.cssRules);
        const first = all.findIndex(rule => rule.selectorText === '.pinkie-msg-row' && rule.style?.getPropertyValue('--msg-accent'));
        const last = all.findIndex((rule, i) => i > first && rule.selectorText === '.pinkie-fail__raw code');
        if (first < 0 || last < first) throw Error('missing native message-action owner');
        return all.slice(first, last + 1).map(rule => ({
          selector: rule.selectorText,
          cssText: rule.cssText,
          background: rule.style?.getPropertyValue('background'),
          color: rule.style?.getPropertyValue('color'),
          display: rule.style?.getPropertyValue('display'),
          important: Array.from(rule.style || []).filter(prop => rule.style.getPropertyPriority(prop) === 'important'),
        }));
      }, css);
      assert.ok(rules.length > 20);
      return rules;
    } finally {await browser.close();}
  })();
  return snapshot;
}
export async function messageActionRule(selector) {
  const rules = (await messageActionRules()).filter(rule => selectorKey(rule.selector) === selectorKey(selector));
  assert.equal(rules.length, 1, selector);
  return rules[0];
}
export async function messageActionStyleText() {
  return (await messageActionRules()).map(rule => rule.cssText).join('\n');
}
