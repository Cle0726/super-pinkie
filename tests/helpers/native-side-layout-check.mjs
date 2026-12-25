import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {nativeSideLayoutCss} from './native-side-layout-css.mjs';
import {REPO_ROOT, installRealControlUi, launchRealBrowser, openRealScenePage, startRealUiServer} from '../visual/lib/real-harness.mjs';
import {comparePng} from '../visual/lib/png-diff.mjs';

const LEGACY='laolao-side-layout.js';
const selector='aside.sidebar .sidebar-nav > .nav-section.nav-section--more > .nav-section__label';

export async function checkNativeSideLayout(){
  const installed=installRealControlUi();
  const hasLegacy=fs.existsSync(path.join(REPO_ROOT,'ui/injections',LEGACY));
  let baseline, candidate, browser;
  const reports=[];
  try {
    const controlUiDir=path.join(installed.runDir,'native-side-layout');
    fs.cpSync(installed.controlUiDir, controlUiDir,{recursive:true});
    const entry=path.join(controlUiDir,'index.html');
    fs.writeFileSync(entry,fs.readFileSync(entry,'utf8').replace(/<script\b[^>]*\bsrc=["'][^"']*laolao-side-layout\.js[^"']*["'][^>]*>\s*<\/script>/gi,''));
    fs.rmSync(path.join(controlUiDir,LEGACY),{force:true});
    if(hasLegacy)baseline=await startRealUiServer({...installed,ports:[0]});
    candidate=await startRealUiServer({...installed,controlUiDir,ports:[0]});
    browser=await launchRealBrowser();
    for(const theme of ['day','night']){
      const snaps=[];
      for(const [kind,server] of (hasLegacy?[['legacy',baseline],['native',candidate]]:[['native',candidate]])){
        const {context,page,pageErrors}=await openRealScenePage(browser,server.origin,'sidebar-expanded',theme);
        try {
          const more=page.locator(selector);
          await more.waitFor({state:'attached'});
          const original=await more.elementHandle();
          await page.waitForFunction(selector=>{
            const el=document.querySelector(selector);
            return el?.classList.contains('laolao-classic-more')&&el.getAttribute('type')==='button';
          },selector);
          // Multiple direct children are deliberately synthetic legacy residue.
          // The native More button must not be replaced or duplicated on repair.
          await page.evaluate(selector=>{
            const el=document.querySelector(selector), nav=el.closest('.sidebar-nav');
            el.classList.remove('laolao-classic-more');
            el.removeAttribute('type');
            for(let i=0;i<3;i++){
              const old=document.createElement('button');
              old.className='laolao-classic-more side-layout-test-stray';
              nav.append(old);
            }
          },selector);
          await page.waitForFunction(selector=>{
            const el=document.querySelector(selector);
            return el?.classList.contains('laolao-classic-more')&&el.getAttribute('type')==='button'&&!document.querySelector('.side-layout-test-stray');
          },selector);
          assert.ok(await original.evaluate(el=>el.isConnected),'live native More label retained');
          assert.equal(await more.count(),1);
          assert.equal(await page.locator('aside.sidebar .sidebar-nav > .laolao-classic-more').count(),0);
          const screenshot=await page.locator('aside.sidebar').screenshot({animations:'disabled',timeout:7000});
          if(kind==='native'){
            assert.equal(await page.locator('script[src*="laolao-side-layout.js"]').count(),0);
            // Simulate a replacement sidebar-nav host without moving the actual
            // Lit-owned host. The real watcher must repair a fresh nav once it exists.
            await page.evaluate(selector=>{
              const old=document.querySelector(selector).closest('.sidebar-nav');
              old.classList.remove('sidebar-nav');
              const probe=document.createElement('nav');
              probe.className='sidebar-nav';
              probe.id='side-layout-test-rebuilt';
              probe.innerHTML='<button class="laolao-classic-more side-layout-test-stray"></button><div class="nav-section nav-section--more"><button class="nav-section__label">More</button></div>';
              old.before(probe);
            },selector);
            await page.waitForFunction(()=>{
              const root=document.querySelector('#side-layout-test-rebuilt');
              const label=root?.querySelector('.nav-section__label');
              return label?.classList.contains('laolao-classic-more')&&label.getAttribute('type')==='button'&&!root.querySelector('.side-layout-test-stray');
            });
          }
          assert.deepEqual(pageErrors,[]);
          snaps.push(screenshot);
        } finally {await context.close()}
      }
      let diff=null;
      if(hasLegacy){
        diff=comparePng(snaps[1],snaps[0],{channelTolerance:10});
        assert.ok(!diff.dimensionMismatch&&diff.diffPercent<=0.1,theme+' side layout diff '+diff.diffPercent+'%');
      }
      reports.push({theme,diffPixels:diff?.diffPixels??null,diffPercent:diff?.diffPercent??null});
    }
    return reports;
  }finally{try{await browser?.close()}finally{try{await baseline?.close();await candidate?.close()}finally{installed.cleanup()}}}
}

export async function checkNativeSideLayoutUpgrade(){
  const installed=installRealControlUi();
  try {
    const staged=path.join(installed.runDir,'dirty-side-layout'), control=path.join(staged,'dist','control-ui');
    fs.cpSync(installed.controlUiDir,control,{recursive:true});
    fs.copyFileSync(path.join(installed.packageDir,'pinkie-patches.json'),path.join(staged,'pinkie-patches.json'));
    const entry=path.join(control,'index.html'), html=fs.readFileSync(entry,'utf8');
    const native=html.match(/<script[^>]*type="module"[^>]*src="([^"]*assets\/index-[^/"?]+\.js)"/);
    assert.ok(native,'actual hashed compiled entry');
    fs.writeFileSync(path.join(control,LEGACY),'// stale layout script');
    fs.writeFileSync(path.join(control,'laolao-side-layout.css'),'/* stale side layout CSS */');
    fs.writeFileSync(entry,html.replace('</head>','<script defer src="/laolao-side-layout.js?v=stale"></script></head>'));
    execFileSync(process.platform==='win32'?'python':'python3',[path.join(REPO_ROOT,'tools/ui-parity/bundle.py'),'install','--root',REPO_ROOT,'--control-ui',control],{stdio:'pipe'});
    const updated=fs.readFileSync(entry,'utf8');
    const tags=[...updated.matchAll(/<script[^>]*type="module"[^>]*src="([^"]*assets\/index-[^/"?]+\.js)"/g)];
    assert.deepEqual(tags.map(m=>m[1]),[native[1]],'one native entry');
    assert.doesNotMatch(updated,/laolao-side-layout\.js/);
    assert.equal(fs.existsSync(path.join(control,LEGACY)),false);
    const source=fs.readFileSync(path.join(control,native[1]),'utf8');
    assert.match(source,/nav-section--more/);
    assert.match(source,/requestAnimationFrame/);
    assert.equal(fs.existsSync(path.join(control,'laolao-side-layout.css')),false,'stale CSS removed');
    assert.doesNotMatch(updated,/laolao-side-layout\.css/);
    assert.match(await nativeSideLayoutCss(),/grid-template-columns:minmax\(0,1fr\) var\(--laolao-window-rail-reserve\)/);
  }finally{installed.cleanup()}
}
