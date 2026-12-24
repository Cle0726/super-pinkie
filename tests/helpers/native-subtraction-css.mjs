import assert from 'node:assert/strict';
import {controlStyles} from '../../tools/study-desk/control-assets.mjs';
import {launchRealBrowser} from '../visual/lib/real-harness.mjs';

// Inspect the exact packaged stylesheet in the requested browser, not a copy
// of the retired injection. Keep other suites' shared helper unchanged.
let snapshot;
export const selectorKey = value => value.replace(/["']/g, '').replace(/\s*([=,>+~])\s*/g, '$1').replace(/\(\s+/g,'(').replace(/\s+\)/g,')').replace(/\s+/g, ' ').trim();
export function selectorParts(value) {
  let depth = 0, quote = '', escaped = false, current = '';
  const out = [];
  for (const ch of value) {
    if (escaped) { current += ch; escaped = false; continue; }
    if (ch === '\\') { current += ch; escaped = true; continue; }
    if (quote) { current += ch; if (ch === quote) quote = ''; continue; }
    if (ch === '"' || ch === "'") { quote = ch; current += ch; continue; }
    if (ch === '(' || ch === '[') depth++;
    if (ch === ')' || ch === ']') depth--;
    if (ch === ',' && depth === 0) { out.push(current.trim()); current = ''; continue; }
    current += ch;
  }
  if (current.trim()) out.push(current.trim());
  return out;
}
export function nativeSubtractionRules() {
  snapshot ??= (async () => {
    const css = await controlStyles('#laolao-project-scope');
    const browser = await launchRealBrowser(process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium');
    try {
      const page = await browser.newPage();
      await page.route('**/*', route => route.abort());
      return await page.evaluate(css => {
        const sheet = new CSSStyleSheet();
        sheet.replaceSync(css);
        const result = [];
        function visit(rules, at = []) {
          for (const rule of rules) {
            if (rule.selectorText && rule.style) {
              result.push({selector:rule.selectorText, decl:Object.fromEntries(Array.from(rule.style, k => [k,rule.style.getPropertyValue(k).trim()])), at});
            } else if (rule.cssRules) {
              visit(rule.cssRules,[...at,rule.cssText.slice(0,rule.cssText.indexOf('{')).trim()]);
            }
          }
        }
        visit(sheet.cssRules);
        return result;
      }, css);
    } finally { await browser.close(); }
  })();
  return snapshot;
}
export function hasSelector(rule, selector) {
  return selectorParts(rule.selector).some(part => selectorKey(part) === selectorKey(selector));
}
export async function exactRules(selector, property, value) {
  const rules = (await nativeSubtractionRules()).filter(rule => hasSelector(rule,selector)
    && (property === undefined || rule.decl[property] === value));
  assert.ok(rules.length, `native CSS missing ${selector} ${property || ''}: ${value || ''}`);
  return rules;
}


// Exercise effective styles where the native implementation moved a
// positioning/display owner, so a declaration alone cannot mask a regression.
export async function withSubtractionPage(run) {
  const css = await controlStyles('#laolao-project-scope');
  const browser = await launchRealBrowser(process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium');
  try {
    const page = await browser.newPage({viewport:{width:640,height:600}});
    await page.route('**/*', route => route.abort());
    return await run(page, css);
  } finally { await browser.close(); }
}
