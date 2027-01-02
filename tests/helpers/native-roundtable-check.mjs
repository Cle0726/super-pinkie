import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {REPO_ROOT, installRealControlUi, launchRealBrowser, openRealScenePage, startRealUiServer} from '../visual/lib/real-harness.mjs';
import {comparePng} from '../visual/lib/png-diff.mjs';
import {ENTRY_ORDER,ENTRY_NOTICE} from './native-rail-entry-check.mjs';

export async function checkNativeRoundtable(){
  const installed=installRealControlUi();
  let baseline, candidate, browser;
  const hasLegacy=fs.existsSync(path.join(REPO_ROOT,'ui/injections/laolao-roundtable-entry.js'));
  const hasLegacyParty=fs.existsSync(path.join(REPO_ROOT,'ui/injections/laolao-party-entry.js'));
  const reports=[];
  try{
    const controlUiDir=path.join(installed.runDir,'native-roundtable');
    fs.cpSync(installed.controlUiDir,controlUiDir,{recursive:true});
    const index=path.join(controlUiDir,'index.html');
    fs.writeFileSync(index,fs.readFileSync(index,'utf8').replace(/<script\b[^>]*\bsrc=["'][^"']*laolao-(?:party|roundtable)-entry\.js[^"']*["'][^>]*>\s*<\/script>/gi,''));
    fs.rmSync(path.join(controlUiDir,'laolao-roundtable-entry.js'),{force:true});
    fs.rmSync(path.join(controlUiDir,'laolao-party-entry.js'),{force:true});
    if(hasLegacy||hasLegacyParty)baseline=await startRealUiServer({...installed,ports:[0]});
    candidate=await startRealUiServer({...installed,controlUiDir,ports:[0]});
    browser=await launchRealBrowser();
    for(const theme of ['day','night']){
      const snaps=[];
      for(const [kind,server] of ((hasLegacy||hasLegacyParty)?[['legacy',baseline],['native',candidate]]:[['native',candidate]])){
        const {context,page,pageErrors}=await openRealScenePage(browser,server.origin,'home-learning',theme,{withHistory:true});
        try{
          const entry=page.locator('#pinkie-roundtable-entry');
          await entry.waitFor({state:'attached'});
          assert.ok(await entry.isHidden());
          assert.equal(await page.getByRole('button',{name:'灵感圆桌'}).count(),0);
          await page.locator('#pinkie-appearance-entry').waitFor();
          const shape=await entry.evaluate(el=>({parent:el.parentElement.classList.contains('chat-workspace-rail'),tag:el.tagName,type:el.type,title:el.title,href:el.getAttribute('href'),text:el.textContent,icon:el.querySelector('svg.pinkie-ic')?.getAttribute('data-pinkie-ic'),images:el.querySelectorAll('img').length,modeOption:!!el.closest('.mode-option,.mode-switcher')}));
          assert.deepEqual(shape,{parent:true,tag:'BUTTON',type:'button',title:'灵感圆桌（开发中）',href:null,text:'灵感圆桌',icon:'roundtable',images:0,modeOption:false});
          const order=()=>page.evaluate(ids=>[...document.querySelector('.chat-workspace-rail').children].map(el=>el.id).filter(id=>ids.includes(id)),ENTRY_ORDER);
          assert.deepEqual(await order(),ENTRY_ORDER);
          snaps.push(await page.locator('.chat-workspace-rail').screenshot({animations:'disabled',timeout:8000}));
          const url=page.url(), composer=page.locator('.agent-chat__composer-combobox textarea:visible, .agent-chat__input textarea:visible').first(), draft='合成草稿，保留不发送';
          await composer.fill(draft);
          // Real browser activation must not dispatch a shell bridge or try the
          // unfinished independent roundtable service. All sinks are synthetic.
          const outbound=[];
          const roundtableTarget=url=>url.port==='18891'||url.pathname.startsWith('/roundtable/');
          const rejectRoundtable=route=>{outbound.push(new URL(route.request().url()).pathname);return route.abort()};
          await context.route(roundtableTarget,rejectRoundtable);
          await page.evaluate(()=>{
            window.__testRoundtableBridgeCalls=[];
            window.__testOriginalWebkit=Object.getOwnPropertyDescriptor(window,'webkit');
            Object.defineProperty(window,'webkit',{value:{messageHandlers:{laolaoRoundtable:{postMessage:()=>window.__testRoundtableBridgeCalls.push('laolaoRoundtable')}}},configurable:true});
          });
          await entry.dispatchEvent('click');
          await page.getByText(ENTRY_NOTICE,{exact:true}).waitFor({state:'visible'});
          assert.equal(page.url(),url);assert.equal(context.pages().length,1);
          assert.equal(await page.locator('html').getAttribute('data-laolao-mode'),'learning');
          assert.equal(await composer.inputValue(),draft);
          assert.deepEqual(outbound,[]);
          assert.deepEqual(await page.evaluate(()=>window.__testRoundtableBridgeCalls),[]);
          await context.unroute(roundtableTarget,rejectRoundtable);
          await page.evaluate(()=>{
            const original=window.__testOriginalWebkit;
            if(original)Object.defineProperty(window,'webkit',original);else delete window.webkit;
            delete window.__testOriginalWebkit;delete window.__testRoundtableBridgeCalls;
          });
          if(kind==='native'){
            assert.equal(await page.locator('script[src*="laolao-roundtable-entry.js"]').count(),0);
            assert.equal(await page.locator('script[src*="laolao-party-entry.js"]').count(),0,'native party owns its rail entry');
            assert.equal(await page.locator('#pinkie-roundtable-entry-style').count(),1);
            const quiet=await page.evaluate(()=>window.__pinkieQuiet.list().map(x=>x.name));
            assert.ok(!quiet.includes('party-entry'),'native party has no legacy polling registration');
            assert.ok(!quiet.includes('roundtable-entry'),'native roundtable has no legacy polling registration');
            // Test both existing-entry mount orders, including the train#625
            // roundtable-before-moon case. Invoke the production mode sync.
            for(const existing of ['pinkie-roundtable-entry','pinkie-party-entry']){
              for(const sharedOrder of [true,false]){
                await page.evaluate(({existing,sharedOrder})=>{
                  const rail=document.querySelector('.chat-workspace-rail');
                  const removed=existing==='pinkie-party-entry'?'pinkie-roundtable-entry':'pinkie-party-entry';
                  rail.querySelector('#'+removed).remove();
                  const moon=rail.querySelector('#pinkie-night-rail-entry');
                  moon.remove();
                  if(!sharedOrder){
                    const old=window.Pinkie.domWatch.placeInRail;
                    window.Pinkie.domWatch.placeInRail=undefined;
                    window.dispatchEvent(new Event('laolao:modechange'));
                    queueMicrotask(()=>{window.Pinkie.domWatch.placeInRail=old;old(rail,moon)});
                  }else{
                    window.dispatchEvent(new Event('laolao:modechange'));
                    queueMicrotask(()=>window.Pinkie.domWatch.placeInRail(rail,moon));
                  }
                },{existing,sharedOrder});
                await page.waitForFunction(ids=>JSON.stringify([...document.querySelector('.chat-workspace-rail').children].map(el=>el.id).filter(id=>ids.includes(id)))===JSON.stringify(ids),ENTRY_ORDER);
                assert.equal(await page.locator('#pinkie-roundtable-entry').count(),1);
                assert.deepEqual(await order(),ENTRY_ORDER);
              }
            }
            // A real mode event must remove the roundtable while Metre owns the
            // display, and restore a single entry on return. Nothing is sent.
            await page.evaluate(()=>{
              document.documentElement.setAttribute('data-laolao-mode','metre');
              window.dispatchEvent(new Event('laolao:modechange'));
            });
            await entry.waitFor({state:'detached'});
            await page.locator('#pinkie-party-entry').waitFor({state:'detached'});
            await page.locator('#pinkie-appearance-entry').waitFor({state:'detached'});
            await page.evaluate(()=>{
              document.documentElement.setAttribute('data-laolao-mode','learning');
              window.dispatchEvent(new Event('laolao:modechange'));
            });
            await entry.waitFor({state:'attached'});
            await page.locator('#pinkie-party-entry').waitFor({state:'attached'});
            await page.locator('#pinkie-appearance-entry').waitFor();
            assert.ok(await entry.isHidden());
            assert.ok(await page.locator('#pinkie-party-entry').isHidden());
            assert.equal(await page.locator('#pinkie-party-entry').count(),1);
            assert.equal(await entry.count(),1);
          }
          assert.deepEqual(pageErrors,[]);
        }finally{await context.close()}
      }
      let diff=null;
      if(hasLegacy||hasLegacyParty){
        diff=comparePng(snaps[1],snaps[0],{channelTolerance:10});
        assert.ok(!diff.dimensionMismatch&&diff.diffPercent<=0.1,theme+' native roundtable diff '+diff.diffPercent+'%');
      }
      reports.push({theme,diffPixels:diff?.diffPixels??null,diffPercent:diff?.diffPercent??null});
    }
    return reports;
  } finally {try{await browser?.close()}finally{try{await baseline?.close();await candidate?.close()}finally{installed.cleanup()}}}
}
