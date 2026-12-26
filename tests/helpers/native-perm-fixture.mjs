// Isolated composer tests supply their established static shell + fake RPC.
// Bootstrap the packaged permission owner, not the old script or a copied
// implementation. Keep the shell inert; real installed pages separately
// exercise the actual application registration and approval component.
import {bootControlUi} from './control-ui-native.mjs';
import {metreNativeRules,metreRuleText} from './metre-native-style-subsets.mjs';
import assert from 'node:assert/strict';

const ownsSelector = rule => /pk-perm|pk-title|pk-zh|exec-approval/.test(rule.selector || '') || Object.keys(rule.decl||{}).some(key=>key.startsWith('--pk-perm-')) || /^pk-perm/.test(rule.keyframe || '');
export async function nativePermCss() {
  const rules=(await metreNativeRules()).filter(ownsSelector);
  assert.ok(rules.some(r=>r.selector?.includes('.pk-perm-pop__row')));
  return rules.map(metreRuleText).join('\n');
}
export async function permFixtureOrigin(page, html) {
  const origin='http://perm.fixture.invalid/';
  await page.route('**/*',route=>route.abort());
  await page.route(origin, route=>route.fulfill({contentType:'text/html',body:html}));
  await page.goto(origin);
}
export async function bootMetrePermFixture(page, {nativeApproval=false,staticComposer=false}={}) {
  await page.evaluate(({nativeApproval,staticComposer}) => {
    const mode=document.documentElement.dataset.laolaoMode;
    localStorage.setItem('laolao:active-mode',mode);
    localStorage.setItem('laolao.workspaceMode.v1',mode);
    localStorage.setItem('openclaw.i18n.locale','zh-CN');
    // The bootstrap intentionally requires the app marker. Do not mount a
    // second real application over the existing test-owned fixture shell.
    for(const tag of ['openclaw-app','openclaw-chat-pane',...(!nativeApproval?['openclaw-exec-approval']:[])]) {
      if(!customElements.get(tag)) customElements.define(tag,class extends HTMLElement{});
    }
    if(nativeApproval)document.querySelector('openclaw-exec-approval')?.replaceChildren();
    if(!document.querySelector('openclaw-app')) {
      const root=document.createElement('openclaw-app');root.hidden=true;document.body.append(root);
    }
    // The original isolated visual-order/star fixtures explicitly supply their
    // own engine, session-tool and deep-think shell controls. Represent those
    // existing owners without fetching their source or mounting another app.
    if(staticComposer){
      for(const file of ['laolao-metre-engine.js','laolao-deep-think.js']){
        const marker=document.createElement('script');marker.type='application/json';marker.src='/'+file;document.head.append(marker);
      }
      window.PinkieSessionTools=Object.freeze({});
    }
    const pane=document.querySelector('openclaw-chat-pane');
    window.__permFixture={mode,title:document.title,night:document.documentElement.hasAttribute('data-pinkie-night'),sidebar:window.__laolaoSidebar,notify:window.__pinkieRunNotify,paneState:pane?.state};
    for(const style of document.querySelectorAll('style')) style.dataset.permFixtureStyle='';
  },{nativeApproval,staticComposer});
  await bootControlUi(page,()=>!!window.PinkieMetrePerm?.refresh,{inlineStyles:true});
  await page.evaluate(()=>{
    // Keep the original isolated shell layout, not unrelated app skin rules.
    // Read owner styles directly from the loaded bundle's CSSOM.
    const pick=rules=>[...rules].map(rule=>{
      if(rule.selectorText && (/pk-perm|pk-title|pk-zh|exec-approval/.test(rule.selectorText)||[...rule.style].some(key=>key.startsWith('--pk-perm-'))))return rule.cssText;
      if(rule.name && /^pk-perm/.test(rule.name))return rule.cssText;
      if(rule.cssRules){const children=pick(rule.cssRules);if(children.length)return rule.cssText.slice(0,rule.cssText.indexOf('{'))+'{'+children.join('\n')+'}';}
      return '';
    }).filter(Boolean);
    const sheets=[...document.styleSheets].filter(x=>x.ownerNode instanceof HTMLStyleElement&&!x.ownerNode.hasAttribute('data-perm-fixture-style'));
    const css=sheets.flatMap(x=>pick(x.cssRules)).join('\n');
    if(!css.includes('.pk-perm-pop__row'))throw Error('missing packaged native permission stylesheet');
    for(const sheet of sheets)sheet.ownerNode.remove();
    const s=document.createElement('style');s.textContent=css;document.head.append(s);
    const fixture=window.__permFixture;
    window.__laolaoSidebar=fixture.sidebar;
    document.title=fixture.title;
    if(fixture.notify)window.__pinkieRunNotify=fixture.notify;
    const pane=document.querySelector('openclaw-chat-pane');if(pane)pane.state=fixture.paneState;
    document.documentElement.dataset.laolaoMode=fixture.mode;
    document.documentElement.toggleAttribute('data-pinkie-night',fixture.night);
  });
  assert.equal(await page.evaluate(()=>typeof window.PinkieMetrePerm?.dispose),'function','compiled permission owner installed');
}
