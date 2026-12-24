import assert from 'node:assert/strict';
import {controlStyles} from '../../tools/study-desk/control-assets.mjs';
import {launchRealBrowser} from '../visual/lib/real-harness.mjs';
import {selectorKey} from './native-skin-style.mjs';

export const settingsRoot = ':is(#laolao-user-settings, #pinkie-native-user-settings)';
export const settingsNightFlags = ['[data-pinkie-night]', '[data-theme-mode="dark"]', '[data-theme="dark"]', '[data-color-scheme="dark"]'];
export const settingsNightSelector = suffix => settingsNightFlags.map(flag => `html${flag} ${settingsRoot}${suffix}`).join(', ');
let snapshot;
// Install the actual compiled owner rules, preserving native selectors, shorthand
// declarations and nested media scope. Do not manufacture the retired sheet or
// pull in unrelated application rules which could mask a negative fixture.
export function nativeSettingsCss() {
  snapshot ??= (async () => {
    const browser = await launchRealBrowser(process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium');
    try {
      const page = await browser.newPage();
      await page.route('**/*', route => route.abort());
      return await page.evaluate(css => {
        const sheet = new CSSStyleSheet();
        sheet.replaceSync(css);
        const rules = [];
        const visit = (list, at = []) => [...list].flatMap(rule => {
          if (rule.selectorText && rule.style) {
            const selector = rule.selectorText;
            const owned = (selector.includes('#laolao-user-settings') && selector.includes('#pinkie-native-user-settings'))
              || selector.includes('body[data-pinkie-user-settings')
              || (selector.startsWith('html:not(') && selector.includes('.config-view-toggle') && (selector.includes('.page-title') || selector.includes('.qs-segmented__btn:not(')))
              || selector === '#pinkie-native-user-settings';
            if (!owned) return [];
            const properties = new Set([...rule.style, 'background', 'border-color', 'overflow', 'flex-wrap', 'color', 'display']);
            const decl = Object.fromEntries([...properties].map(key => [key, rule.style.getPropertyValue(key).trim()]).filter(([,value]) => value));
            const important = [...properties].filter(key => rule.style.getPropertyPriority(key) === 'important');
            rules.push({selector, decl, important, at, text:rule.cssText});
            return [rule.cssText];
          }
          if (!rule.cssRules) return [];
          const heading = rule.cssText.slice(0, rule.cssText.indexOf('{')).trim();
          const children = visit(rule.cssRules, [...at, heading]);
          return children.length ? [`${heading} {\n${children.join('\n')}\n}`] : [];
        });
        return {css:visit(sheet.cssRules).join('\n'), rules};
      }, await controlStyles('#laolao-user-settings', '#pinkie-native-user-settings'));
    } finally { await browser.close(); }
  })();
  return snapshot;
}

export async function settingsRule(selector, property) {
  const {rules} = await nativeSettingsCss();
  const matches = rules.filter(rule => selectorKey(rule.selector) === selectorKey(selector) && rule.at.length === 0 && (!property || Object.hasOwn(rule.decl, property)));
  assert.equal(matches.length, 1, `expected one native settings rule ${selector} ${property || ''}`);
  return matches[0];
}
export const cssValue = value => value.replace(/\s*,\s*/g, ',').replace(/\(\s*/g, '(').replace(/\s*\)/g, ')').trim();
export function replaceOwnedRule(css, rule, replacement) {
  assert.equal(css.split(rule.text).length, 2, `one native owner for ${rule.selector}`);
  const result = css.replace(rule.text, replacement);
  assert.notEqual(result, css, `negative control changed ${rule.selector}`);
  return result;
}
