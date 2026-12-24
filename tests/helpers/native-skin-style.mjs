import '../visual/lib/empty-upstream-env.mjs';
import assert from 'node:assert/strict';
import {controlStyles,controlAssets} from '../../tools/study-desk/control-assets.mjs';
import {launchRealBrowser} from '../visual/lib/real-harness.mjs';

// CSSOM of the actual Control UI build, not a copy of the retired Product CSS.
// Browser serialization avoids depending on old whitespace and quote style.
let snapshot;
export function nativeSkinRules() {
  snapshot ??= (async () => {
    const css=await controlStyles();
    const browser=await launchRealBrowser(process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium');
    try {
      const page=await browser.newPage();
      await page.route('**/*',route=>route.abort());
      return await page.evaluate(css=>{
        const sheet=new CSSStyleSheet();
        sheet.replaceSync(css);
        const result=[];
        const visit=(rules,at=[])=>{
          for(const rule of rules) {
            if(rule.selectorText&&rule.style) {
              const decl=Object.fromEntries(Array.from(rule.style,key=>[key,rule.style.getPropertyValue(key).trim()]));
              const important=Array.from(rule.style).filter(key=>rule.style.getPropertyPriority(key)==='important');
              result.push({selector:rule.selectorText,decl,important,at});
            } else if(rule.cssRules) {
              visit(rule.cssRules,[...at,rule.cssText.slice(0,rule.cssText.indexOf('{')).trim()]);
            }
          }
        };
        visit(sheet.cssRules);
        return result;
      },css);
    } finally {await browser.close();}
  })();
  return snapshot;
}

export const selectorKey=value=>value.replace(/["']/g,'').replace(/\s*([=,()>+~])\s*/g,'$1').replace(/\s+/g,' ').trim();
export async function findSkinRules(selector, {property, at}={}) {
  const key=selectorKey(selector);
  return (await nativeSkinRules()).filter(rule=>selectorKey(rule.selector).includes(key)
    && (!property || Object.hasOwn(rule.decl,property))
    && (!at || rule.at.some(a=>selectorKey(a).includes(selectorKey(at)))));
}
export async function skinRule(selector, property, at) {
  const rules=await findSkinRules(selector,{property,at});
  assert.ok(rules.length,`native CSS missing ${selector} ${property||''}`);
  return rules.at(-1);
}
export const ruleText=rule=>`${rule.selector} { ${Object.entries(rule.decl).map(([key,value])=>`${key}: ${value}${rule.important.includes(key)?' !important':''};`).join(' ')} }`;

export async function assertNativeSkinRegistration(...names) {
  const fs=await import('node:fs/promises');
  const fragment=await fs.readFile(new URL('../../ui/injections/laolao-head.fragment.html',import.meta.url),'utf8');
  const markers={
    'laolao-theme.css':'.chat-thread',
    'laolao-ui-subtraction.css':'#laolao-project-scope',
    'laolao-sidebar-surface.css':'.sidebar-shell__footer',
    'laolao-redesign.css':'--r4-col',
    'laolao-workbench.css':'.pk-wb-tab__label',
    'laolao-night.css':'data-pinkie-night',
    'laolao-metre-skin.css':'.pinkie-crew',
    'laolao-platform-surface.css':'.desk-date-row',
    'laolao-composer-tray.css':'.pinkie-tray-btn',
  };
  for(const name of names) {
    assert.ok(markers[name],name);
    assert.ok(!fragment.includes('/'+name+'?'),name+' must not be registered twice');
  }
  await controlStyles(...names.map(name=>markers[name]));
  if(names.includes('laolao-metre-skin.css')){
    const path=await import('node:path');
    const {root,entry}=await controlAssets();
    const compiled=await fs.readFile(path.join(root,entry),'utf8');
    assert.ok(compiled.includes('data-cle-skin')&&compiled.includes('laolao-metre-skin.css'),'native inline Metre stylesheet owner ships in the compiled entry');
  }
}
