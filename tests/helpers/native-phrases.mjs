import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {controlAssets} from '../../tools/study-desk/control-assets.mjs';
import {mountControlStyles} from './control-ui-native.mjs';

const ORIGIN = 'http://pinkie-native-phrases.test';

// Exercise the actual installed candidate entry. Negative controls can remove
// a specifically asserted native table entry from the served JS response;
// neither the production bundle nor the baseline is changed.
// beforeEntry lets a test add routes on top of the asset routes before the app entry runs.
export async function openNativePhrases(browser, transform, beforeEntry) {
  const page = await browser.newPage({reducedMotion:'reduce'});
  try {
    const {root,entry}=await controlAssets();
    await page.route('**/*',route=>route.abort());
    await page.routeWebSocket('**/*',socket=>socket.close());
    await page.route(ORIGIN+'/',route=>route.fulfill({contentType:'text/html; charset=utf-8',body:'<!doctype html><html data-laolao-mode="chat"><body></body></html>'}));
    await page.goto(ORIGIN+'/');
    await mountControlStyles(page);
    if (transform) {
      const source=await fs.readFile(path.join(root,entry),'utf8');
      await page.route(new URL(entry,ORIGIN).href,route=>route.fulfill({contentType:'application/javascript; charset=utf-8',body:transform(source)}));
    }
    if (beforeEntry) await beforeEntry(page);
    assert.equal(await page.locator('script[src*="laolao-phrases.js"]').count(),0);
    await page.addScriptTag({type:'module',url:new URL(entry,ORIGIN).href});
    await page.waitForFunction(()=>typeof window.Pinkie?.phrases?.localizeAddedSubtree==='function',null,{timeout:15000});
    // The zh table is a lazy chunk. Until it lands, labels keep the upstream
    // wording, so hand the page over only once a label really localizes.
    await page.waitForFunction(()=>{
      const wanted=localStorage.getItem('openclaw.i18n.locale')||navigator.language;
      if(!wanted.startsWith('zh'))return true;
      const probe=document.createElement('button');
      probe.setAttribute('aria-label','Color mode: Dark');
      document.body.append(probe);
      try{
        window.Pinkie.phrases.localizeAddedSubtree(probe);
        return probe.getAttribute('aria-label')!=='Color mode: Dark';
      }finally{probe.remove();}
    },null,{timeout:15000});
    return page;
  }catch(error){await page.close();throw error;}
}

// Each sample holds a real text node between Lit binding-comment equivalents.
// Keep parent/node identity and whitespace intact across two localizations.
export async function localizeSamples(page,samples) {
  return page.evaluate(samples=>{
    const root=document.createElement('div');
    document.body.append(root);
    try {
      const cases=samples.map(({value,chain})=>{
        let current=root;
        for(const [tag,classes] of chain){
          const child=document.createElement(tag);
          child.className=classes;
          current.append(child);
          current=child;
        }
        const node=document.createTextNode(value);
        const start=document.createComment('lit-start');
        const end=document.createComment('lit-end');
        current.append(start,node,end);
        return {current,node,start,end};
      });
      for(let i=0;i<2;i++)window.Pinkie.phrases.localizeAddedSubtree(root);
      return cases.map(({current,node,start,end})=>{
        if(node.parentNode!==current||start.parentNode!==current||end.parentNode!==current||start.nextSibling!==node||node.nextSibling!==end) throw Error('native localization destroyed a Lit binding');
        return node.nodeValue;
      });
    }finally{root.remove();}
  },samples);
}


/** Several bindings share the same label element (e.g. Activity's live count).
 * Assert every comment and text node survives both localization and a Lit-like
 * subsequent count write, so the test detects a destructive textContent rewrite.
 */
export async function localizeBindings(page, chain, values, updateIndex, updatedValue) {
  return page.evaluate(({chain, values, updateIndex, updatedValue})=>{
    const root=document.createElement('div');
    document.body.append(root);
    try {
      let current=root;
      for(const [tag,classes] of chain) {
        const child=document.createElement(tag);
        child.className=classes;
        current.append(child);
        current=child;
      }
      const bindings=values.map(value=>{
        const start=document.createComment('lit-start'),end=document.createComment('lit-end');
        const node=document.createTextNode(value);
        current.append(start,node,end);
        return {start,node,end};
      });
      const read=()=>bindings.map(({start,node,end})=>{
        if(node.parentNode!==current||start.parentNode!==current||end.parentNode!==current||
          start.nextSibling!==node||node.nextSibling!==end) throw Error('native localization destroyed a Lit binding');
        return node.nodeValue;
      });
      window.Pinkie.phrases.localizeAddedSubtree(root);
      const first=read();
      bindings[updateIndex].node.nodeValue=updatedValue;
      window.Pinkie.phrases.localizeAddedSubtree(root);
      return {first,updated:read()};
    } finally {root.remove();}
  },{chain,values,updateIndex,updatedValue});
}
