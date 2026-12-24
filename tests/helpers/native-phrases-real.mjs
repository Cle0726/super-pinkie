// Shipped native phrase owner, real DOM, only synthetic loopback Control UI.
import '../visual/lib/empty-upstream-env.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {installRealControlUi,startRealUiServer,openRealScenePage,launchRealBrowser} from '../visual/lib/real-harness.mjs';
let fixture;
export async function closePhrases(){if(fixture){const pending=fixture;fixture=undefined;await (await pending).close();}}
const LEAF_ATTRS=['value','title','aria-label','alt','placeholder','data-message-text','data-pinkie-runtime-error'];
export function describeTextNode(node){
 const parents=[];
 for(let parent=node.parentElement;parent;parent=parent.parentElement){
 const attrs=Object.fromEntries(LEAF_ATTRS.map(name=>[name,parent.getAttribute?.(name)]).filter(([,value])=>value!==null&&value!==undefined));
 parents.unshift({tag:(parent.tagName||'span').toLowerCase(),classes:[...(parent.classes||parent.classSet||[])].join(' '),attrs});}
 return {value:node.nodeValue,parents};
}
async function start(negativePairs=[],initScript){
 const installed=installRealControlUi();
 const controlUiDir=negativePairs.length?path.join(installed.runDir,'phrase-negative-ui'):installed.controlUiDir;
 if(negativePairs.length)fs.cpSync(installed.controlUiDir,controlUiDir,{recursive:true});
 const index=path.join(controlUiDir,'index.html');
 const html=fs.readFileSync(index,'utf8');
 // Isolated omission is temporary, and makes native owner—not the legacy VM—the measured subject.
 const withoutLegacy=html.replace(/<script\b[^>]*\bsrc=["'][^"']*\/laolao-phrases\.js(?:\?[^"']*)?["'][^>]*><\/script>/g,'');
 fs.writeFileSync(index,withoutLegacy);
 let restored;
 if(negativePairs.length){
 const entry=html.match(/<script[^>]*type="module"[^>]*src="([^"]+)"/)?.[1];assert.ok(entry);
 const file=path.join(controlUiDir,entry.replace(/^\//,'').split('?')[0]);
 const original=fs.readFileSync(file,'utf8');let next=original;
 for(const [en,zh] of negativePairs){
 const pair='[`'+en+'`,`'+zh+'`]';assert.equal(next.split(pair).length-1,1,'compiled entry '+en);
 if(next.includes(pair+','))next=next.replace(pair+',','');else{assert.ok(next.includes(','+pair));next=next.replace(','+pair,'');}}
 fs.writeFileSync(file,next);restored=()=>fs.writeFileSync(file,original);}
 let server,browser,context;
 try{
 server=await startRealUiServer({...installed,controlUiDir,ports:[0]});
 browser=await launchRealBrowser(process.env.PINKIE_IMAGE_UI_ENGINE||'chromium');
 const orig=browser.newContext.bind(browser);
 browser.newContext=async(...args)=>{const c=await orig(...args);await c.route('**/*',r=>{const u=new URL(r.request().url());return u.origin===server.origin||['data:','blob:','about:'].includes(u.protocol)?r.continue():r.abort('blockedbyclient')});await c.routeWebSocket('**/*',w=>w.close());if(initScript)await c.addInitScript(initScript);return c;};
 const opened=await openRealScenePage(browser,server.origin,'home-chat','day');context=opened.context;
 await opened.page.waitForFunction(()=>window.Pinkie&&'phrases' in window.Pinkie);
 return {...opened,close:async()=>{try{await context.close()}finally{try{await browser.close()}finally{try{await server.close()}finally{restored?.();installed.cleanup();}}}}};
 }catch(error){try{await context?.close();await browser?.close();await server?.close();}finally{restored?.();installed.cleanup();}throw error;}
}
export async function nativePhrasePage(){fixture??=start();return fixture;}
export async function withNativePhrases(fn,{initScript}={}){if(initScript)await closePhrases();const ui=initScript?await start([],initScript):await nativePhrasePage();try{const result=await fn(ui.page);assert.deepEqual(ui.pageErrors,[]);assert.deepEqual(ui.failedRequests,[]);return result;}finally{if(initScript)await ui.close();}}
export async function translateCases(cases,{mode='chat',negativePairs=[]}={}){
 const owned=negativePairs.length>0;if(owned)await closePhrases();
 const ui=owned?await start(negativePairs):await nativePhrasePage();
 try{
 const result=await ui.page.evaluate(({cases,mode})=>{
 const api=window.Pinkie.phrases,root=document.documentElement;const previous=root.getAttribute('data-laolao-mode');root.setAttribute('data-laolao-mode',mode);
 try{return cases.map(({value,parents,html})=>{
 let leaf,top;
 if(html){const template=document.createElement('template');template.innerHTML=html;top=template.content.firstElementChild;leaf=[top,...top.querySelectorAll('*')].at(-1);}
 else{for(const {tag,classes,attrs} of parents||[]){const el=document.createElement(tag);el.className=classes;for(const [name,val] of Object.entries(attrs))el.setAttribute(name,val);if(leaf)leaf.append(el);else top=el;leaf=el;}}
 if(!leaf){leaf=top=document.createElement('span');}
 const marker=document.createComment('Lit test binding'),node=document.createTextNode(value);leaf.append(marker,node);
 api.localizeAddedSubtree(top);api.localizeAddedSubtree(top);
 return{text:node.nodeValue,retained:marker.parentNode===leaf&&node.parentNode===leaf,attrs:Object.fromEntries([...leaf.attributes].map(attr=>[attr.name,attr.value])),bubbleAttrs:Object.fromEntries([...(leaf.closest('.chat-bubble')?.attributes||[])].map(attr=>[attr.name,attr.value]))};
 });}finally{if(previous===null)root.removeAttribute('data-laolao-mode');else root.setAttribute('data-laolao-mode',previous);}
 },{cases,mode});assert.ok(result.every(row=>row.retained),'localized Lit marker and original text node must survive');assert.deepEqual(ui.pageErrors,[]);assert.deepEqual(ui.failedRequests,[]);return result;
 }finally{if(owned)await ui.close();}
}
export async function translateNode(node,mode='chat'){const [result]=await translateCases([describeTextNode(node)],{mode});node.nodeValue=result.text;return result.text;}
export async function phraseLabels(){return withNativePhrases(page=>page.evaluate(()=>({...window.__pinkieToolLabels})));}
export function assertRetiredPhrases(){const root=path.resolve(import.meta.dirname,'../..');assert.ok(!fs.existsSync(path.join(root,'ui/injections/laolao-phrases.js')));const ledger=JSON.parse(fs.readFileSync(path.join(root,'tools/health/baseline.json'),'utf8'));assert.ok(!ledger.injections['ui/injections/laolao-phrases.js']);}
