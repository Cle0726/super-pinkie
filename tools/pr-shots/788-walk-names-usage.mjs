#!/usr/bin/env node
import fs from 'node:fs'; import path from 'node:path'; import crypto from 'node:crypto'; import {fileURLToPath} from 'node:url';
import * as H from '../../tests/visual/lib/real-harness.mjs';
const args=process.argv.slice(2), at=args.indexOf('--out'); const out=path.resolve(at>=0 ? args[at+1] : process.env.PINKIE_SHOTS_OUT || 'shots'); fs.mkdirSync(out,{recursive:true});
const root=fileURLToPath(new URL('../../',import.meta.url));
// Seed an isolated on-disk configuration, then serve its catalog through the fake gateway.
const badConfig={models:{providers:{mm:{models:[
 {id:'deepseek-v4.1-flash',name:'DeepSeek V4.1 Flash \u00c2\u00b7 WB',available:true,contextWindow:128000,reasoning:true},
 {id:'deepseek-v4-pro',name:'DeepSeek V4 Pro \u00c2\u00b7 WB',available:true,contextWindow:128000,reasoning:true},
]}}}};
const ins=H.installRealControlUi({repoRoot:root});
const configFile=path.join(ins.runDir,'openclaw.json'); fs.writeFileSync(configFile,JSON.stringify(badConfig));
const models=JSON.parse(fs.readFileSync(configFile,'utf8')).models.providers.mm.models.map(m=>({...m,provider:'mm'}));
const seed=new Function(`window.__realHarnessModels = ${JSON.stringify(models)}; for (const s of window.__fakeExtraSessions || []) { s.modelProvider='mm'; s.model='deepseek-v4.1-flash'; }`);
const server=await H.startRealUiServer({controlUiDir:ins.controlUiDir,repoRoot:root,runDir:ins.runDir}); const browser=await H.launchRealBrowser(); const rows=[]; const report=[];
try {
 for (const theme of ['day','night']) for (const width of [1440,820]) for (const scene of ['chat','usage']) {
  const {context,page,pageErrors}=await H.openRealScenePage(browser,server.origin,scene==='chat'?'home-chat':'metre-board',theme,{initScript:seed});
  try {
   await page.setViewportSize({width,height:900});
   if(scene==='chat') {
    // The fake gateway's default current session otherwise points at Gemini.
    await page.evaluate(() => {
     const sidebar=window.__laolaoSidebar, original=sidebar.gwRequest.bind(sidebar);
     sidebar.gwRequest=async (...args) => { const result=await original(...args); if(args[0]==='sessions.list' && Array.isArray(result?.sessions)) return {...result,sessions:result.sessions.map(s=>({...s,modelProvider:'mm',model:'deepseek-v4.1-flash'}))}; return result; };
    });
    await page.click('details.chat-controls__model > summary, details.chat-controls__model-picker > summary');
    await H.waitModelPickerReady(page);
    const all=page.locator('.pinkie-model-filters button').filter({hasText:/全部/}).first(); if(await all.count()) await all.click();
    await page.waitForTimeout(300);
   } else {
    await page.evaluate(()=>{window.__pinkieMetreBoard?.close?.(); const shell=document.querySelector('openclaw-app-shell');const nav=[shell,shell?.context].find(o=>typeof o?.navigate==='function'); if(nav)nav.navigate('usage');else{history.pushState({},'','/usage');dispatchEvent(new PopStateEvent('popstate'));}});
    await page.waitForSelector('openclaw-usage-page'); await page.waitForFunction(()=>{const el=document.querySelector('openclaw-usage-page');return el && !el.usageLoading && el.usageResult;},{timeout:15000});
   }
   const state=await page.evaluate(()=>({mode:document.documentElement.dataset.laolaoMode,path:location.pathname,labels:[...document.querySelectorAll('.pinkie-external-model-name,.chat-controls__model-option-title,.pinkie-fallback-option')].filter(e=>e.getClientRects().length).map(e=>e.textContent.trim()),subtitle:!!document.querySelector('openclaw-usage-page .page-sub')?.getClientRects().length,tip:!!document.querySelector('openclaw-usage-page .usage-filter-row > .usage-query-hint')?.getClientRects().length}));
   if(scene==='usage' && (state.mode!=='metre'||state.subtitle||state.tip)) throw Error('usage text was not hidden: '+JSON.stringify(state));
   if(scene==='chat' && (!state.labels[0]?.includes('DeepSeek') || !state.labels.some(x=>x.includes('Pro')) || state.labels.some(x=>x.includes('\u00c2\u00b7')))) throw Error('model picker did not show repaired seeded names: '+JSON.stringify(state));
   const name=`788-${scene}-${theme}-${width}`, file=name+'.png', buf=await page.screenshot({path:path.join(out,file),animations:'disabled',caret:'hide'});
   rows.push({name,file,os:process.platform,browser:H.resolveRealEngine()||'chromium',width,height:900,bytes:buf.length,sha256:crypto.createHash('sha256').update(buf).digest('hex')});report.push({scene,theme,width,state,pageErrors});
  } finally {await context.close();}
 }
} finally {await browser.close();await server.close();ins.cleanup();fs.writeFileSync(path.join(out,'report.json'),JSON.stringify(report,null,2));fs.writeFileSync(path.join(out,'shots.jsonl'),rows.map(x=>JSON.stringify(x)+'\n').join(''));}
