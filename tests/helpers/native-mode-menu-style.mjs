import '../visual/lib/empty-upstream-env.mjs';
import assert from 'node:assert/strict';
import {controlStyles} from '../../tools/study-desk/control-assets.mjs';
import {launchRealBrowser} from '../visual/lib/real-harness.mjs';

let loaded;
export function nativeModeMenuStyle() {
  loaded ??= (async () => {
    const css = await controlStyles('.laolao-mode-button__portrait', 'laolao-mode-fx-halo-breathe');
    const browser = await launchRealBrowser(process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium');
    try {
      const page = await browser.newPage();
      await page.route('**/*', route => route.abort());
      return await page.evaluate(css => {
        const sheet = new CSSStyleSheet();
        sheet.replaceSync(css);
        const rules = [], frames = [];
        const read = style => ({
          ...Object.fromEntries([...style].map(name => [name, style.getPropertyValue(name).trim()])),
          animation: style.animation, transition: style.transition, background: style.background,
        });
        function visit(list, at=[]) {
          for (const rule of list) {
            if (rule.name?.startsWith('laolao-mode-fx-') && rule.cssRules) {
              frames.push({name:rule.name,decls:[...rule.cssRules].map(frame=>read(frame.style))});
            } else if (rule.selectorText?.includes('laolao-mode') && rule.style) {
              rules.push({selector:rule.selectorText, at, decl:read(rule.style), important:[...rule.style].filter(name=>rule.style.getPropertyPriority(name)==='important')});
            } else if (rule.cssRules) {
              visit(rule.cssRules,[...at,rule.conditionText||'']);
            }
          }
        }
        visit(sheet.cssRules);
        return {rules,frames};
      },css);
    } finally {await browser.close();}
  })();
  return loaded;
}

export async function assertNativeModeMenuRegistration() {
  const fs=await import('node:fs/promises');
  const fragment=await fs.readFile(new URL('../../ui/injections/laolao-head.fragment.html',import.meta.url),'utf8');
  assert.ok(!fragment.includes('/laolao-mode-menu-fx.css?'),'native owner must not be registered twice');
  const {rules,frames}=await nativeModeMenuStyle();
  assert.ok(rules.some(rule=>rule.selector.includes('.laolao-mode-button__portrait')));
  assert.ok(frames.some(frame=>frame.name==='laolao-mode-fx-halo-breathe'));
}

export const dayInkRules=async()=>{
  const {rules}=await nativeModeMenuStyle();
  return rules.filter(rule=>rule.selector.includes('.laolao-mode-menu__option') && Object.hasOwn(rule.decl,'--mode-button-ink'));
};
