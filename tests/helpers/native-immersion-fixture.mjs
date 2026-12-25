import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {controlAssets} from '../../tools/study-desk/control-assets.mjs';
import {launchRealBrowser} from '../visual/lib/real-harness.mjs';
import {mountControlStyles} from './control-ui-native.mjs';

// The browser runs the installed candidate's actual bundled guard. Match the
// precise guard and its send-side flyAway caller; do not accidentally mutate
// any of the other Enter handlers in the native control UI.
const GUARD = /([\w$]+)=>\{\1\.key!==`Enter`\|\|\1\.shiftKey\|\|\1\.isComposing\|\|\1\.keyCode===229\|\|\1\.altKey\|\|([\w$]+)\(\)\|\|\1\.target\?\.closest\?\.\(`\.agent-chat__composer-combobox textarea`\)\&\&([\w$]+)\(\)\}/g;
export function nativeImmersionGuard(code) {
  const matches=[...code.matchAll(GUARD)];
  assert.equal(matches.length,1,'one actual native immersion fly-away Enter guard');
  return matches[0];
}
export function nativeImmersionNegative(code) {
  const m=nativeImmersionGuard(code);
  const broken=code.slice(0,m.index)+m[0].replace('||'+m[1]+'.keyCode===229','')+code.slice(m.index+m[0].length);
  assert.notEqual(broken,code);
  return broken;
}
export async function nativeImmersionCode(){
  const {root,entry}=await controlAssets();
  return fs.readFileSync(path.join(root,entry),'utf8');
}
export async function withNativeImmersion(run,{engine=process.env.PINKIE_IMAGE_UI_ENGINE||'chromium',broken=false,reducedMotion='no-preference',init}={}){
  const {root,entry}=await controlAssets();
  const code=fs.readFileSync(path.join(root,entry),'utf8');
  const browser=await launchRealBrowser(engine);
  let context;
  try{
    context=await browser.newContext({reducedMotion,serviceWorkers:'block',viewport:{width:900,height:600}});
    const page=await context.newPage();
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    const origin='http://immersion-native.test/';
    await page.route('**/*',r=>r.abort());
    await page.routeWebSocket('**/*',socket=>socket.close());
    await page.route(origin,r=>r.fulfill({contentType:'text/html',body:'<!doctype html><html data-laolao-mode="chat"><body><section class="card chat"><div class="chat-thread"></div><div class="agent-chat__input"><div class="agent-chat__composer-combobox"><textarea>草稿</textarea></div></div></section></body></html>'}));
    await page.route(origin+'assets/**',r=>{
      const pathname=new URL(r.request().url()).pathname;
      if(pathname===new URL(entry,origin).pathname) return r.fulfill({contentType:'text/javascript',body:broken?nativeImmersionNegative(code):code});
      const file=path.join(root,pathname);
      return fs.existsSync(file)?r.fulfill({path:file}):r.abort();
    });
    await page.goto(origin);
    // Ghosts and sparkles are fixed-position in the actual product styles.
    // Without those styles WebKit's real ResizeObserver sees transient
    // document-flow resize loops when the fly-away ghost is appended.
    await mountControlStyles(page,undefined,{inlineStyles:true});
    await page.route(new URL(entry,origin).href,r=>r.fulfill({contentType:'text/javascript',body:broken?nativeImmersionNegative(code):code}));
    await page.evaluate(()=>sessionStorage.setItem('laolao:startup-home-seen','1'));
    if(init)await page.evaluate(init);
    await page.addScriptTag({type:'module',url:new URL(entry,origin).href});
    await page.waitForFunction(()=>typeof window.__pinkieImmersion?.flyAway==='function');
    assert.equal(await page.locator('script[src*="laolao-immersion.js"]').count(),0);
    await run(page);
    assert.deepEqual(errors,[]);
  }finally{await context?.close();await browser.close();}
}
