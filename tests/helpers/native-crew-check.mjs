import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {REPO_ROOT, installRealControlUi, launchRealBrowser, openRealScenePage, startRealUiServer} from '../visual/lib/real-harness.mjs';
import {comparePng} from '../visual/lib/png-diff.mjs';

const family = [
  {key:'agent:project:a',title:'合成甲',mode:'project',status:'done'},
  {key:'agent:thinking:b',title:'合成乙',mode:'ideas',status:'waiting'},
  {key:'agent:main:c',title:'合成丙',mode:'chat',status:'running'},
  {key:'agent:learning:d',title:'合成丁',mode:'learning',status:'error'},
];

export async function checkNativeCrew() {
  const installed=installRealControlUi();
  let baseline, candidate, browser;
  const evidence=[];
  const hasLegacy=fs.existsSync(path.join(REPO_ROOT,'ui/injections/laolao-crew.js'));
  try {
    const controlUiDir=path.join(installed.runDir,'native-crew-cutover');
    fs.cpSync(installed.controlUiDir,controlUiDir,{recursive:true});
    const index=path.join(controlUiDir,'index.html');
    fs.writeFileSync(index,fs.readFileSync(index,'utf8').replace(/<script\b[^>]*\bsrc=["'][^"']*laolao-crew\.js[^"']*["'][^>]*>\s*<\/script>/gi,''));
    fs.rmSync(path.join(controlUiDir,'laolao-crew.js'),{force:true});
    if(hasLegacy)baseline=await startRealUiServer({...installed,ports:[0]});
    candidate=await startRealUiServer({...installed,controlUiDir,ports:[0]});
    browser=await launchRealBrowser();
    for(const theme of ['day','night']){
      const pair=[];
      for(const [kind,server] of (hasLegacy?[['legacy',baseline],['native',candidate]]:[['native',candidate]])){
        const {context,page,pageErrors}=await openRealScenePage(browser,server.origin,'long-conversation',theme,{withHistory:true});
        try{
          const data=await page.evaluate(rows=>{
            const api=window.PinkieCrew;
            const child=(key,status,mode='chat')=>({key,title:key,mode,status});
            const running=[child('a','running'),child('b','running'),child('c','running')];
            const mixed=[child('a','done'),child('b','running'),child('c','waiting','ideas'),child('d','error'),child('x','nonsense'),null];
            const summary={
              empty:api.summarize([]),nullTotal:api.summarize(null).total,running:api.summarize(running).label,
              mixed:api.summarize(mixed),done:api.summarize([child('a','done'),child('b','done')]).label,
              metreRunning:api.summarize(running,true).label,
              metreMixed:api.summarize([child('a','done'),child('b','running')],true).label,
              metreDone:api.summarize([child('a','done'),child('b','done')],true).label,
              many:api.summarize(Array.from({length:8},(_,i)=>child('k'+i,i<2?'running':'done'))),
            };
            const counters={rpc:0,fetch:0,interval:0,observer:0,frame:0};
            const oldFetch=window.fetch, oldInterval=window.setInterval, oldObserver=window.MutationObserver, oldFrame=window.requestAnimationFrame;
            const bridge=window.__laolaoSidebar, oldRpc=bridge?.gwRequest;
            // This synthetic family is supplied to the production bridge just as session-cards supplies it.
            // Loading a model, network request, or real session navigation is never needed here.
            const composer=document.querySelector('.agent-chat__composer-shell') || document.querySelector('.agent-chat__input');
            try{
              window.fetch=(...args)=>{counters.fetch++;throw Error('unexpected fetch')};
              window.setInterval=(...args)=>{counters.interval++;throw Error('unexpected interval')};
              window.MutationObserver=class {constructor(){counters.observer++;throw Error('unexpected observer')}};
              window.requestAnimationFrame=(...args)=>{counters.frame++;throw Error('unexpected frame')};
              if(bridge && typeof oldRpc==='function')bridge.gwRequest=(...args)=>{counters.rpc++;throw Error('unexpected RPC')};
              api.clear();api.render(composer,rows,'agent:project:synthetic');
            }finally{
              window.fetch=oldFetch;window.setInterval=oldInterval;window.MutationObserver=oldObserver;window.requestAnimationFrame=oldFrame;
              if(bridge&&typeof oldRpc==='function')bridge.gwRequest=oldRpc;
            }
              const strip=document.querySelector('.pinkie-crew');
              const buttons=[...strip.querySelectorAll('button')].map(b=>[b.dataset.mode,b.getAttribute('aria-label'),b.dataset.pinkieTooltip,b.className]);
              let opened=null;
              const trap=e=>{opened=e.detail.sessionKey;e.stopImmediatePropagation();e.preventDefault();};
              window.addEventListener('pinkie:open-session-in-mode',trap,{capture:true,once:true});
              strip.querySelector('button').click();
              window.removeEventListener('pinkie:open-session-in-mode',trap,true);
              // Keep the actual renderer's DOM/position as a visual snapshot.
              // The live card poll is free to clear its original strip afterward.
              const visual = strip.cloneNode(true);
              visual.dataset.crewSnapshot = "1";
              api.clear();
              composer.before(visual);
              return {summary,counters,buttons,opened,role:strip.getAttribute('role'),label:strip.getAttribute('aria-label'),
                native: window.Pinkie?.crew===api, oldScript:!!document.querySelector('script[src*="laolao-crew.js"]')};

          },family);
          const screenshot=await page.locator('[data-crew-snapshot]').screenshot({animations:'disabled',timeout:5000});
          assert.deepEqual(pageErrors,[]);
          assert.deepEqual(data.counters,{rpc:0,fetch:0,interval:0,observer:0,frame:0});
          assert.equal(data.opened,'agent:thinking:b');
          assert.equal(data.role,'group');
          assert.equal(data.label,'碧琪分头在忙 · 2/4 回来了');
          if(kind==='native'){assert.equal(data.oldScript,false);assert.equal(data.native,true);}
          delete data.oldScript;delete data.native;
          await page.evaluate(()=>{window.PinkieCrew.clear();document.querySelector('[data-crew-snapshot]')?.remove();});
          assert.equal(await page.locator('[data-crew-snapshot]').count(),0);
          pair.push({data,screenshot});
        }finally{await context.close()}
      }
      let diff=null;
      if(hasLegacy){
        assert.deepEqual(pair[1].data,pair[0].data,theme+' DOM/API');
        diff=comparePng(pair[1].screenshot,pair[0].screenshot,{channelTolerance:10});
        assert.ok(!diff.dimensionMismatch&&diff.diffPercent<=0.1,theme+' strip pixel mismatch '+JSON.stringify({diffPercent:diff.diffPercent,diffPixels:diff.diffPixels}));
      }
      evidence.push({theme,summary:pair.at(-1).data.summary,diffPixels:diff?.diffPixels??null,diffPercent:diff?.diffPercent??null});
    }
    return evidence;
  } finally {
    try{await browser?.close()}finally{try{await baseline?.close();await candidate?.close()}finally{installed.cleanup()}}
  }
}
