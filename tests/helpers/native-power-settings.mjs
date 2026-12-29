// The real compiled Control UI boot owns the power dialog. Serve only local
// assets into the same deliberately minimal rail fixture as the old test.
import '../visual/lib/empty-upstream-env.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {controlAssets} from '../../tools/study-desk/control-assets.mjs';
import {launchRealBrowser} from '../visual/lib/real-harness.mjs';
const assetsRoot=fileURLToPath(new URL('../../ui/assets/',import.meta.url));
const origin='https://power-settings-fixture.invalid';
export {launchRealBrowser};
export async function nativePowerPage(browser,{width=820,theme='day',priorOwner=false,deviceScaleFactor=1,storedTuning}={}) {
  const {root,entry,styles}=await controlAssets();
  const context=await browser.newContext({viewport:{width,height:820},deviceScaleFactor,colorScheme:theme==='night'?'dark':'light',serviceWorkers:'block'});
  const page=await context.newPage(),errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await context.addInitScript(()=>{
    const key=Symbol.for('test.power.probes'), probe={polls:[],observers:[],motionCalls:[],directMotionWrites:[],motionDepth:0};
    window[key]=probe;
    const ownsPower=fn=>typeof fn==='function'&&String(fn).includes('pinkie-power-entry');
    const define=Object.defineProperty;
    Object.defineProperty=function(target,name,descriptor){
      if(name==='domWatch'&&descriptor?.value?.poll){
        const api=descriptor.value;
        const wrapped={...api,poll(fn,ms,...args){if(ownsPower(fn))probe.polls.push(ms);return Reflect.apply(api.poll,api,[fn,ms,...args]);}};
        descriptor={...descriptor,value:Object.freeze(wrapped)};
      }
      if(name==='__pinkieMotion'&&descriptor?.value?.set){
        const api=descriptor.value,descriptors=Object.getOwnPropertyDescriptors(api),set=api.set;
        descriptors.set={...descriptors.set,value:function(value){probe.motionCalls.push(value);probe.motionDepth++;try{return Reflect.apply(set,api,[value]);}finally{probe.motionDepth--;}}};
        descriptor={...descriptor,value:Object.freeze(Object.defineProperties({},descriptors))};
      }
      return Reflect.apply(define,Object,[target,name,descriptor]);
    };
    const Observer=window.MutationObserver;
    window.MutationObserver=new Proxy(Observer,{construct(target,args,newTarget){if(ownsPower(args[0]))probe.observers.push('raw');return Reflect.construct(target,args,newTarget);}});
    const writes=Storage.prototype.setItem;
    Storage.prototype.setItem=function(name,value){if(name==='pinkie.motion.reduce.v1'&&!probe.motionDepth)probe.directMotionWrites.push(value);return Reflect.apply(writes,this,[name,value]);};
  });
  if(storedTuning!==undefined)await context.addInitScript(raw=>{localStorage.setItem('pinkie.tuning.v1',raw);},storedTuning);
  if(priorOwner)await context.addInitScript(()=>{const previous=Object.freeze({open(){},close(){},sentinel:'legacy'});window.__pinkiePower=previous;window[Symbol.for('test.power.owner')]=previous;});
  const document=`<!doctype html><html data-theme-mode="${theme==='night'?'dark':'light'}"><head>${styles.map(src=>`<link rel="stylesheet" href="${src}">`).join('')}<script type="module" src="${entry}"></script></head><body><button type="button">背景控件</button><aside class="chat-workspace-rail"><button type="button" id="pinkie-roundtable-entry">灵感圆桌</button></aside></body></html>`;
  await page.route('**/*',async route=>{
    const url=new URL(route.request().url());
    if(url.origin!==origin)return route.abort();
    if(url.pathname==='/')return route.fulfill({contentType:'text/html',body:document});
    const rel=url.pathname.slice(1);
    if(rel.includes('..')||rel.includes('\\'))return route.abort();
    const files=rel.startsWith('assets/')?[path.join(root,rel)]:[path.join(root,rel),path.join(assetsRoot,rel)];
    for(const file of files){let info;try{info=await fs.stat(file);}catch{continue;}if(info.isFile())return route.fulfill({path:file});}
    return route.abort();
  });
  try {
    await page.goto(origin,{waitUntil:'load'});
    await page.waitForFunction(()=>window.__pinkiePowerNative===true&&typeof window.__pinkiePower?.open==='function');
    if(!priorOwner)await page.locator('#pinkie-power-entry').waitFor({state:'attached'});
    // The historical focus fixture isolates just the dialog sheet + rail. Full
    // Control UI skin rules intentionally hide the rail on a 390px page. Take
    // its actual compiled CSSOM rules (including nested media conditions) and
    // remove the unrelated application sheets, not the power dialog styles.
    const isolated=await page.evaluate(()=>{
      const selected=rules=>[...rules].flatMap(rule=>{
        if(rule.selectorText)return /#pinkie-power|\.pinkie-power__/.test(rule.selectorText)?[rule.cssText]:[];
        if(rule.cssRules){const children=selected(rule.cssRules);return children.length?[rule.cssText.slice(0,rule.cssText.indexOf('{'))+'{'+children.join('\n')+'}']:[];}
        return [];
      });
      const links=[...document.querySelectorAll('link[rel="stylesheet"]')];
      const matches=links.flatMap(link=>selected(link.sheet?.cssRules||[]));
      for(const link of links)link.remove();
      const style=document.createElement('style');style.textContent=matches.join('\n');document.head.append(style);
      return matches.length;
    });
    assert.ok(isolated>20,'the actual bundle must contain the native power style rules');
    return {context,page,pageErrors:errors};
  }catch(error){await context.close();throw error;}
}
// The installed Core artifact (not a copy of the retired injection) supplies
// the store for all product-side tuning tests.
export function nativeTuningFixture() {
  let browser;
  const getBrowser=()=>browser??=launchRealBrowser();
  const close=async()=>{if(browser)await (await browser).close();};
  const evaluateTuning=async(evaluate,options)=>{
    const {context,page,pageErrors}=await nativePowerPage(await getBrowser(),options);
    try{
      const owner=await page.evaluate(()=>!!window.PinkieTuning&&window.Pinkie?.tuning===window.PinkieTuning);
      assert.equal(owner,true,'the compiled native tuning boot owns the shared API');
      const result=await page.evaluate(evaluate);
      assert.deepEqual(pageErrors,[]);
      return result;
    }finally{await context.close();}
  };
  return Object.assign(evaluateTuning,{getBrowser,close});
}
let snapshot;
export function nativePowerSnapshot(fixtureBrowser){return snapshot??=(async()=>{
  const browser=fixtureBrowser??await launchRealBrowser();
  try{
    const {context,page,pageErrors}=await nativePowerPage(browser);
    try {
      const info=await page.evaluate(async()=>{
        const P=window.__pinkiePower,T=window.PinkieTuning,M=window.__pinkieMotion;
        const reads=[],restore=[];
        const deny=name=>{reads.push(name);throw Error('power hardware probe: '+name);};
        const replace=(obj,key,descriptor)=>{const old=Object.getOwnPropertyDescriptor(obj,key);Object.defineProperty(obj,key,{configurable:true,...descriptor});restore.push(()=>old?Object.defineProperty(obj,key,old):delete obj[key]);};
        const root=document.documentElement;
        const prevAuto=T.auto,prevMotion=M.reduce;
        const rail=document.getElementById('pinkie-power-entry');
        try{
          for(const key of ['hardwareConcurrency','deviceMemory','gpu','getBattery'])replace(navigator,key,{get:()=>deny(key)});
          replace(window,'matchMedia',{value:()=>deny('matchMedia')});
          for(const ctor of [window.WebGLRenderingContext,window.WebGL2RenderingContext])if(ctor?.prototype?.getExtension){const proto=ctor.prototype,original=proto.getExtension;replace(proto,'getExtension',{value:function(name,...args){if(String(name).toLowerCase()==='webgl_debug_renderer_info')return deny('WEBGL_debug_renderer_info');return Reflect.apply(original,this,[name,...args]);}});}
          T.setLevel('saver');
          T.set('history.pageSize', 128);
          T.setLevel('standard');
          T.setAuto(true);
          T.setEase({'effects.ambientFps':20,'render.pixelRatio':'low'});
          T.num('effects.ambientFps',30);
          T.pixelRatio(2);
          T.setEase({});
          T.reset();
          P.open();
        }finally{for(const reset of restore.reverse())reset();}
        const sheet=document.getElementById('pinkie-power');
        const row=title=>[...sheet.querySelectorAll('.pinkie-power__row')].find(e=>e.textContent.includes(title));
        const clickOther=(r,value)=>{const radio=[...r.querySelectorAll('button[role="radio"]')];const chosen=radio.find(b=>b.getAttribute('aria-checked')!=='true');if(!chosen)throw Error('missing alternate toggle '+value);chosen.click();};
        const autoRow=row('卡的时候自动减负');clickOther(autoRow,'auto');const autoChanged=T.auto!==prevAuto;
        const motionRow=row('减少动效'), probes=window[Symbol.for('test.power.probes')];
        probes.motionCalls.length=0;probes.directMotionWrites.length=0;
        const motionValue=!prevMotion;
        clickOther(motionRow,'motion');const motionChanged=M.reduce!==prevMotion;
        const motionCalls=[...probes.motionCalls], directMotionWrites=[...probes.directMotionWrites];
        const ambientRow=row('聊天背景氛围');clickOther(ambientRow,'ambient');const ambientSaved=JSON.parse(localStorage.getItem('pinkie-buddy-prefs-v1')||'{}').ambient===false;
        // 右栏入口：旧版是一张贴图，新版换成线条图标。
        const railIcon=rail.querySelector('img')?'image':rail.querySelector('svg')?'line':'none';
        const images=[...sheet.querySelectorAll('img'),...rail.querySelectorAll('img')].map(img=>img.getAttribute('src'));
        P.close();
        const oldRail=rail.parentElement;
        const newRail=oldRail.cloneNode(false);newRail.append(oldRail.querySelector('#pinkie-roundtable-entry').cloneNode(true));oldRail.replaceWith(newRail);
        const started=performance.now();while(!newRail.querySelector('#pinkie-power-entry')&&performance.now()-started<2200)await new Promise(resolve=>setTimeout(resolve,30));
        const reattached=!!newRail.querySelector('#pinkie-power-entry');
        return {polls:[...probes.polls],observers:[...probes.observers],reattached,motionCalls,motionValue,directMotionWrites,reads,autoChanged,motionChanged,ambientSaved,images,railIcon,groups:P.GROUPS.flatMap(g=>g.rows).map(r=>({kind:r.kind,key:r.key,title:r.title})),defaults:Object.keys(T.DEFAULTS),railFollowsRoundtable:newRail.querySelector('#pinkie-power-entry')?.previousElementSibling?.id==='pinkie-roundtable-entry',railOwner:rail.parentElement?.classList.contains('chat-workspace-rail'),closed:!P.isOpen,levelIds:P.LEVELS.map(l=>l.id)};
      });
      assert.deepEqual(pageErrors,[]);
      return info;
    }finally{await context.close();}
  }finally{if(!fixtureBrowser)await browser.close();}
})();}
