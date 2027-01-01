// Native Engine owner stylesheet and isolated fixture boot. The module is the
// installed Control UI entry (not a copied Product injection).
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {controlAssets} from '../../tools/study-desk/control-assets.mjs';
import {metreNativeRules,metreRuleText} from './metre-native-style-subsets.mjs';
import {mountControlStyles} from './control-ui-native.mjs';
import {turnOffMonthlyRecap} from './monthly-recap-off.mjs';
let rules;
export function metreEngineRules(){
  rules ??= metreNativeRules().then(all=>{
    const first=all.findIndex(r=>r.selector?.replace(/["']/g,'')==='html[data-laolao-mode=metre] .pk-eng-chip' && r.decl?.display==='inline-flex');
    const last=all.findIndex((r,i)=>i>first&&r.selector==='.pk-eng-more__meta'&&r.decl?.['font-size']==='11.5px');
    assert.ok(first>=0&&last>first,'compiled engine stylesheet owner boundaries');
    const picked=all.slice(first,last+1);
    assert.ok(picked.some(r=>r.selector==='.pk-eng-menu__levels'&&r.decl?.display==='flex'));
    assert.equal(picked.filter(r=>r.keyframe==='pk-eng-pulse').length,1);
    return picked;
  });
  return rules;
}
export const metreEngineCss=()=>metreEngineRules().then(rules=>rules.map(metreRuleText).join('\n'));

export async function metreEngineEntry(){
  const {root,entry}=await controlAssets();
  return fs.readFileSync(path.join(root,entry),'utf8');
}
// Production owner boundaries in the actual emitted entry: the engine's
// exact translation table through its single published native instance.
export async function metreEngineOwnerCode(){
  const code=await metreEngineEntry();
  const first=code.indexOf('chatgpt plus subscription');
  const last=code.indexOf('metreEngine={',first);
  assert.ok(first>=0&&last>first&&code.indexOf('metreEngine={',last+1)===-1,'unique compiled engine owner block');
  return code.slice(first,last);
}
// Negative controls mutate the actual installed bundle, not copied legacy
// code. Restrict replacement to the unique Engine levels owner.
export function mutateEngineLevels(code,mode){
  assert.ok(['unguarded','inside'].includes(mode));
  const mark='pk-eng-menu__levels';
  const i=code.indexOf(mark);
  assert.ok(i>=0 && code.indexOf(mark,i+mark.length)===-1,'unique Engine levels anchor');
  const start=code.slice(Math.max(0,i-300),i);
  const end=code.slice(i,i+800);
  const guard=/\(([$\w]+)\.levels\|\|\[\]\)\.length&&([$\w]+)\.append\(([$\w]+)\)/.exec(end);
  assert.ok(guard,'compiled levels non-empty guard');
  const body=/([$\w]+)\.append\([^;]*?更多引擎/.exec(start)?.[1];
  assert.ok(body&&body!==guard[2],'compiled scrolling body differs from menu');
  const replacement=mode==='unguarded'?guard[2]+'.append('+guard[3]+')':'('+guard[1]+'.levels||[]).length&&'+body+'.append('+guard[3]+')';
  const offset=i+guard.index;
  const next=code.slice(0,offset)+replacement+code.slice(offset+guard[0].length);
  assert.notEqual(next,code,'actual compiled guard mutation');
  return next;
}
// The old upstream-absent counterexample now disables only its actual
// compiled boot entry, not a copied or simulated menu implementation.
export function withoutNativeEngineUpstream(code){
  const start=code.indexOf('`pk-eng-upstream`');
  const end=code.indexOf('`PinkieIcons`',start);
  assert.ok(start>=0&&end>start);
  const segment=code.slice(start,end);
  const boot=/var [\w$]+=[\w$]+\(\{install:\(\)=>([\w$]+)\}\);function \1\(\)\{[\w$]+\(\)\}/g;
  const found=[...segment.matchAll(boot)];assert.equal(found.length,1,'unique compiled upstream boot entry');
  const changed=segment.replace(boot,match=>match.replace(/\{[\w$]+\(\)\}$/,'{}'));
  assert.notEqual(changed,segment);
  return code.slice(0,start)+changed+code.slice(end);
}
export async function bootNativeMetreEngine(page,{mutate,fullStyles=false,recap=false}={}){
  const {entry}=await controlAssets();
  if(!recap) await turnOffMonthlyRecap(page);
  const mode=await page.evaluate(()=>{
    const mode=document.documentElement.dataset.laolaoMode||'metre';
    localStorage.setItem('laolao:active-mode',mode);
    return mode;
  });
  // Keep the precise stylesheet scope supplied in synthetic fixture HTML.
  // Route the actual compiled module assets through the shared helper.
  await mountControlStyles(page,fullStyles?undefined:'/* fixture stylesheet supplied above */',{inlineStyles:true});
  if(!await page.evaluate(()=>!!window.Pinkie?.domWatch)){
    await page.addScriptTag({path:fileURLToPath(new URL('../../ui/injections/laolao-dom-watch.js',import.meta.url))});
  }
  const url=new URL(entry,page.url()).href;
  if(mutate){
    const code=mutate(await metreEngineEntry());
    await page.route(url,r=>r.fulfill({contentType:'application/javascript; charset=utf-8',body:code}));
  }
  await page.addScriptTag({type:'module',url});
  await page.waitForFunction(()=>!!window.Pinkie?.metreEngine);
  await page.evaluate(mode=>document.documentElement.dataset.laolaoMode=mode,mode);
}
