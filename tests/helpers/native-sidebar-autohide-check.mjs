// The actual bundled sidebar and legacy surface styles, isolated fake gateway.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {REPO_ROOT, installRealControlUi, launchRealBrowser, openRealScenePage, startRealUiServer} from '../visual/lib/real-harness.mjs';
import {comparePng} from '../visual/lib/png-diff.mjs';

const readState = page => page.evaluate(() => {
  const root=document.documentElement, side=document.querySelector('aside.sidebar'), edge=document.querySelector('.pinkie-sidebar-edge');
  const get=k=>root.getAttribute('data-pinkie-sidebar-'+k);
  const box=side.getBoundingClientRect();
  return {auto:get('auto'),peek:get('peek'),card:get('card'),collapsed:side.classList.contains('sidebar--collapsed'),inert:side.inert,
    edgeLabel:edge?.getAttribute('aria-label'),toggleLabel:side.querySelector('[data-pinkie-sidebar-toggle]')?.getAttribute('aria-label'),
    radius:getComputedStyle(side).borderRadius,rect:[box.width,box.height]};
});

export async function checkSidebarAutohide(){
  const installed=installRealControlUi();
  let server, native, browser;
  const report=[];
  const hasLegacy=fs.existsSync(path.join(REPO_ROOT,"ui/injections/laolao-sidebar-autohide.js"));
  try{
    const controlUiDir=path.join(installed.runDir,'native-autohide');
    fs.cpSync(installed.controlUiDir,controlUiDir,{recursive:true});
    const index=path.join(controlUiDir,'index.html');
    fs.writeFileSync(index,fs.readFileSync(index,'utf8').replace(/<script\b[^>]*\bsrc=["'][^"']*laolao-sidebar-autohide\.js[^"']*["'][^>]*>\s*<\/script>/gi,''));
    fs.rmSync(path.join(controlUiDir,'laolao-sidebar-autohide.js'),{force:true});
    if(hasLegacy)server=await startRealUiServer({...installed,ports:[0]});
    native=await startRealUiServer({...installed,controlUiDir,ports:[0]});
    browser=await launchRealBrowser();
    for(const theme of ['day','night']){
      const pair=[];
      for(const [kind,host] of (hasLegacy?[['legacy',server],['native',native]]:[['native',native]])){
        const {context,page,pageErrors}=await openRealScenePage(browser,host.origin,'sidebar-collapsed',theme);
        try{
          const hidden=await readState(page);
          assert.equal(hidden.auto,'1');assert.equal(hidden.peek,null);assert.equal(hidden.card,null);
          assert.equal(hidden.collapsed,true);assert.equal(hidden.inert,true);
          assert.equal(hidden.edgeLabel,'显示侧栏');
          await page.locator('.pinkie-sidebar-edge').press('Enter');
          await page.waitForFunction(()=>document.documentElement.getAttribute('data-pinkie-sidebar-peek')==='1' && !document.querySelector('aside.sidebar').classList.contains('sidebar--collapsed'));
          const open=await readState(page);
          assert.equal(open.card,'1');assert.equal(open.inert,false);assert.equal(open.collapsed,false);
          assert.equal(open.radius,'18px');
          const screenshot=await page.locator('aside.sidebar').screenshot({animations:'disabled',timeout:7000});
          // Outside pointer down conceals without opening anything or changing synthetic session data.
          const closing=await page.evaluate(()=>{
            const target=document.querySelector('.chat-main');
            target.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}));
            const root=document.documentElement;
            return {peek:root.getAttribute('data-pinkie-sidebar-peek'),card:root.getAttribute('data-pinkie-sidebar-card'),collapsed:document.querySelector('aside.sidebar').classList.contains('sidebar--collapsed')};
          });
          assert.equal(closing.peek,null);assert.equal(closing.card,'1');assert.equal(closing.collapsed,false);
          await page.waitForFunction(()=>!document.documentElement.hasAttribute('data-pinkie-sidebar-card')&&document.querySelector('aside.sidebar')?.classList.contains('sidebar--collapsed'));
          const closed=await readState(page);
          assert.equal(closed.inert,true);
          await page.setViewportSize({width:1100,height:800});
          await page.waitForFunction(()=>!document.documentElement.hasAttribute('data-pinkie-sidebar-auto'));
          const boundary=await readState(page);
          assert.equal(boundary.auto,null);
          await page.setViewportSize({width:1101,height:800});
          await page.waitForFunction(()=>document.documentElement.getAttribute('data-pinkie-sidebar-auto')==='1');
          const aboveBoundary=await readState(page);
          assert.equal(aboveBoundary.auto,'1');
          // Synthetic profile can enable motion; observe the real translation
          // frames during the transition from temporary peek to pinned sidebar.
          await page.evaluate(()=>{
            window.__pinkieMotion?.set(false);
            const animate=Element.prototype.animate;
            window.__testSidebarShiftFrames=[];
            Element.prototype.animate=function(frames,options){
              if(Array.isArray(frames)&&frames[0]?.transform?.startsWith('translateX(')&&frames.at(-1)?.transform==='translateX(0)'){
                window.__testSidebarShiftFrames.push({thread:this.matches('.shell--chat .chat-thread'),composer:this.matches('.shell--chat .agent-chat__composer-shell'),from:frames[0].transform,to:frames.at(-1).transform});
              }
              return animate.call(this,frames,options);
            };
          });
          await page.locator('.pinkie-sidebar-edge').press('Enter');
          await page.waitForFunction(()=>document.documentElement.getAttribute('data-pinkie-sidebar-peek')==='1'&&!document.querySelector('aside.sidebar').classList.contains('sidebar--collapsed'));
          await page.locator('aside.sidebar [data-pinkie-sidebar-toggle]').click();
          await page.waitForFunction(()=>!document.documentElement.hasAttribute('data-pinkie-sidebar-auto'));
          const shift=await page.evaluate(()=>window.__testSidebarShiftFrames);
          assert.ok(shift.some(frame=>frame.thread||frame.composer),'real content shift animation');
          // The existing mode gate is specific to the topbar drawer-toggle
          // interception, not to hiding the desktop sidebar in Metre.
          const guards=[];
          for(const mode of ['chat','project','thinking','learning','unrestricted','metre']){
            await page.evaluate(()=>{
              const button=document.querySelector('aside.sidebar [data-pinkie-sidebar-toggle]');
              button.removeAttribute('data-pinkie-sidebar-toggle');
              button.setAttribute('aria-label','收起侧边栏');
              // Real native listener must accept the legacy label too.
              button.click();
            });
            await page.waitForFunction(()=>document.documentElement.getAttribute('data-pinkie-sidebar-auto')==='1'&&document.querySelector('aside.sidebar')?.classList.contains('sidebar--collapsed'));
            const result=await page.evaluate(mode=>{
              const root=document.documentElement, previous=root.getAttribute('data-laolao-mode');
              const synthetic=document.createElement('button');
              synthetic.className='topbar-nav-toggle';
              document.body.append(synthetic);
              root.setAttribute('data-laolao-mode',mode);
              const event=new MouseEvent('click',{bubbles:true,cancelable:true});
              synthetic.dispatchEvent(event);
              const state={mode,intercepted:event.defaultPrevented,auto:root.getAttribute('data-pinkie-sidebar-auto')};
              if(previous===null)root.removeAttribute('data-laolao-mode');else root.setAttribute('data-laolao-mode',previous);
              synthetic.remove();
              return state;
            },mode);
            assert.equal(result.intercepted,mode!=='metre',mode+' topbar mode guard');
            assert.equal(result.auto,mode==='metre'?'1':null,mode+' auto state');
            guards.push(result);
          }

          assert.deepEqual(pageErrors,[]);
          if(kind==='native')assert.equal(await page.locator('script[src*="laolao-sidebar-autohide.js"]').count(),0);
          pair.push({hidden,open,closing,closed,boundary,aboveBoundary,shift,guards,screenshot});
        }finally{await context.close()}
      }
      let diff=null;
      if(hasLegacy){
        for(const key of ['hidden','open','closing','closed'])assert.deepEqual(pair[1][key],pair[0][key],theme+' '+key);
        diff=comparePng(pair[1].screenshot,pair[0].screenshot,{channelTolerance:10});
        assert.ok(!diff.dimensionMismatch && diff.diffPercent<=0.1,theme+' peek diff '+diff.diffPercent+'%');
      }
      report.push({theme,diffPixels:diff?.diffPixels??null,diffPercent:diff?.diffPercent??null,states:pair.at(-1)});
      delete report.at(-1).states.screenshot;
    }
    return report;
  }finally{try{await browser?.close()}finally{try{await server?.close();await native?.close()}finally{installed.cleanup()}}}
}
