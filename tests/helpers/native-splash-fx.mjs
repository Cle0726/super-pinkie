import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {bootControlUi} from './control-ui-native.mjs';
import {launchRealBrowser, installRealControlUi, startRealUiServer, openRealScenePage, assertRealPageLoaded} from '../visual/lib/real-harness.mjs';

const product = fileURLToPath(new URL('../../', import.meta.url));
const fragment = fs.readFileSync(path.join(product, 'ui/injections/laolao-body.fragment.html'), 'utf8').replace('id="laolao-splash"', 'id="laolao-splash" data-laolao-splash-controller="1"');

const origin = 'http://splash-fx-fixture.invalid';

// Probe the actual retained splash FX installed beside the compiled Control UI.
// Instrument only WebGL uniform writes to record the rendered pose/timing.
export async function checkRetainedSplashFx() {
  const installed = installRealControlUi();
  let browser;
  try {
    browser = await launchRealBrowser();
    const page = await browser.newPage({viewport: {width: 820, height: 580}, reducedMotion: 'no-preference'});
    try {
      const serve = route => {
        const url = new URL(route.request().url());
        if (url.origin !== origin) return route.abort();
        if (route.request().isNavigationRequest()) return route.fulfill({contentType: 'text/html', body: '<!doctype html><html><body>'+fragment+'</body></html>'});
        const asset = path.resolve(installed.controlUiDir, '.'+url.pathname);
        if (asset.startsWith(path.resolve(installed.controlUiDir)+path.sep) && fs.statSync(asset,{throwIfNoEntry:false})?.isFile()) return route.fulfill({path:asset});
        if (url.pathname === '/__openclaw/control-ui-config.json') return route.fulfill({json:{}});
        return route.fulfill({status:404});
      };
      await page.route('**/*',serve);
      await page.goto(origin+'/');
      await page.addScriptTag({url:origin+'/laolao-splash-fx.js'});
      await bootControlUi(page, () => typeof window.PinkieSplashFx?.play === 'function' && !!window.__pinkieMotion);
      await page.addStyleTag({content: '.laolao-splash::after {animation:none!important;filter:blur(9px)!important}.laolao-splash[data-probe-focus="0"]::after{filter:blur(0px)!important}.laolao-splash[data-probe-focus="18"]::after{filter:blur(18px)!important}'});
      const result = await page.evaluate(async () => {
        const api = window.PinkieSplashFx;
        const host = document.querySelector('#laolao-splash');
        const initialMarkup = host.outerHTML;
        const newHost = () => {document.querySelector('#laolao-splash').outerHTML=initialMarkup;return document.querySelector('#laolao-splash');};
        const names = new WeakMap(), frames = [], current = {};
        const proto = WebGLRenderingContext.prototype;
        const originals = Object.fromEntries(['getUniformLocation','uniform1f','uniform2f','uniform3f','drawArrays'].map(k=>[k,proto[k]]));
        proto.getUniformLocation = function(program,name){const loc=originals.getUniformLocation.call(this,program,name);if(loc) names.set(loc,name);return loc;};
        for (const method of ['uniform1f','uniform2f','uniform3f']) proto[method]=function(loc,...values){const name=names.get(loc);if(name) current[name]=values;return originals[method].call(this,loc,...values);};
        proto.drawArrays=function(...args){if(this.canvas.classList.contains('laolao-splash__gl')&&current.uTime) frames.push(structuredClone(current));return originals.drawArrays.apply(this,args);};
        let handle;
        try {
          window.__pinkieMotion.set(false);
          const supported = api.supported();
          window.__pinkieMotion.set(true);
          const reduced = api.supported();
          window.__pinkieMotion.set(false);
          localStorage.setItem('laolao:splash-fx','off');
          const disabled = api.supported();
          localStorage.removeItem('laolao:splash-fx');
          let hiddenImpact=0;
          const hiddenHost=newHost();
          handle=api.play({host:hiddenHost,onImpact:()=>hiddenImpact++});
          await handle.ready;
          // Flush the already-issued first frame before timing the hidden
          // branch. Driver command queue latency is not a fallback timer.
          hiddenHost.querySelector('.laolao-splash__gl').getContext('webgl').finish();
          Object.defineProperty(document,'hidden',{value:true,configurable:true});
          const hiddenTimers=[];
          const originalSetTimeout=window.setTimeout;
          window.setTimeout=(callback,delay,...args)=>{hiddenTimers.push(delay);return originalSetTimeout(callback,delay,...args);};
          const hiddenStarted=performance.now();
          let hiddenCleanSync=false;
          try { const done=handle.finish(); hiddenCleanSync=!handle.active; await done; } finally { window.setTimeout=originalSetTimeout; delete document.hidden; }
          const hiddenElapsed=performance.now()-hiddenStarted;
          const hiddenClean=!handle.active;
          // Hidden closure is checked before the animated frame probes queue
          // expensive WebGL draws; keep the real elapsed-time bound.
          frames.length=0;

          let impact = 0;
          let clock=1000, rafId=0, first, active;
          const queue=new Map(), realRaf=window.requestAnimationFrame, realCancel=window.cancelAnimationFrame;
          const previousNow=Object.getOwnPropertyDescriptor(performance,'now');
          Object.defineProperty(performance,'now',{configurable:true,value:()=>clock});
          window.requestAnimationFrame=callback=>{queue.set(++rafId,callback);return rafId;};
          window.cancelAnimationFrame=id=>queue.delete(id);
          try {
            handle=api.play({host:newHost(),onImpact:()=>impact++});
            if (!handle) throw Error('WebGL splash unavailable in acceptance browser');
            await handle.ready;
            first=frames[0];
            active=handle.active;
            const finished=handle.finish();
            const exit=api._test.timings.FINISH+api._test.timings.EXIT_DELAY;
            const impactAt=exit+api._test.timings.IMPACT;
            // Sample the exact pre-impact, just-after-impact, peak, and
            // completion frames; scheduler load cannot skip the 90ms window.
            for(const elapsed of [exit,impactAt,impactAt+10,exit+api._test.timings.CHARGE,impactAt+api._test.timings.HOLE+150]){
              clock=1000+elapsed;
              const batch=[...queue];queue.clear();
              for(const [,callback] of batch)callback(clock);
            }
            await finished;
          } finally {
            window.requestAnimationFrame=realRaf;window.cancelAnimationFrame=realCancel;
            if(previousNow)Object.defineProperty(performance,'now',previousNow);else delete performance.now;
          }
          const rendered=frames.filter(f=>f.uCharge);
          const opening=rendered.find(f=>f.uHole?.[2]>0);
          const before=rendered.slice(0,rendered.indexOf(opening)).at(-1);
          const peak=Math.max(...rendered.map(f=>f.uCharge[0]));
          const leftward=rendered.some(f=>f.uHopT?.[0]!==0);
          const finished=!handle.active;
          const endpoints={};
          for (const blur of [0,18]) {
            const focusHost=newHost();
            focusHost.dataset.probeFocus=String(blur);
            const frameIndex=frames.length;
            handle=api.play({host:focusHost});
            await handle.ready;
            endpoints[blur]=frames[frameIndex];
            handle.abort();
          }
          let fallbackImpact=0;
          const fallbackHost=newHost();
          handle=api.play({host:fallbackHost,onImpact:()=>fallbackImpact++});
          await handle.ready;
          const oldRaf=window.requestAnimationFrame;
          window.requestAnimationFrame=()=>0;
          const fallbackStarted=performance.now();
          try { await handle.finish(); } finally { window.requestAnimationFrame=oldRaf; }
          const fallbackElapsed=performance.now()-fallbackStarted;
          const fallbackClean=!handle.active;

          const failingHost=newHost();
          const priorAsset=window.__pinkieAsset;
          window.__pinkieAsset=()=>'/synthetic-missing-splash-art.png';
          let rejected=false;
          try {
            handle=api.play({host:failingHost});
            await handle.ready;
          } catch { rejected=true; }
          finally { window.__pinkieAsset=priorAsset; }
          const cleanFailure=!failingHost.classList.contains('laolao-splash--fx')&&!failingHost.querySelector('.laolao-splash__gl,.laolao-splash__particles,.laolao-splash__gloss,.laolao-splash__tip,.laolao-splash__flash');
          return {supported,reduced,disabled,noHost:api.play({})===null,timings:api._test.timings,urls:api.assetUrls(),first,active,impact,opening,before,peak,leftward,finished,endpoints,hiddenElapsed,hiddenImpact,hiddenClean,hiddenCleanSync,hiddenTimers,fallbackElapsed,fallbackImpact,fallbackClean,rejected,cleanFailure};
        } finally {
          handle?.abort();
          for (const [name,fn] of Object.entries(originals)) proto[name]=fn;
        }
      });
      console.log(`retained hidden finish ${result.hiddenElapsed.toFixed(1)}ms; synchronous cleanup, timers ${JSON.stringify(result.hiddenTimers)}`);
      assert.equal(result.supported,true);
      assert.equal(result.reduced,false);
      assert.equal(result.disabled,false);
      assert.equal(result.noHost,true);
      assert.equal(result.active,true);
      assert.equal(result.finished,true);
      assert.equal(result.impact,1);
      assert.equal(result.hiddenImpact,1);assert.equal(result.hiddenClean,true);
      assert.equal(result.hiddenCleanSync,true,'hidden finish cleans synchronously');
      assert.ok(!result.hiddenTimers.includes(result.timings.FINISH+result.timings.EXIT_DELAY+result.timings.IMPACT+result.timings.HOLE+1500),'hidden finish must not schedule the fallback timer');
      const fallbackMs=result.timings.FINISH+result.timings.EXIT_DELAY+result.timings.IMPACT+result.timings.HOLE+1500;
      assert.ok(result.fallbackElapsed>=fallbackMs-10 && result.fallbackElapsed<fallbackMs+1500,'stalled frame fallback honors the original timeout');
      assert.ok(Math.abs(result.first.uTime[0]-.725)<.001,'half-focus maps to 725ms');
      assert.equal(result.endpoints[0].uTime[0],1.25,'focused CSS starts at OPENING');
      assert.equal(result.endpoints[0].uBlurBg[0],0);
      assert.equal(result.endpoints[18].uTime[0],0,'fully blurred CSS starts at zero');
      assert.equal(result.endpoints[18].uBlurBg[0],1);
      assert.equal(result.fallbackImpact,1);assert.equal(result.fallbackClean,true);
      assert.equal(result.rejected,true);assert.equal(result.cleanFailure,true);
      assert.ok(Math.abs(result.first.uBlurBg[0]-.5)<.01, 'existing CSS focus must not restart from fully blurred');
      assert.equal(result.leftward,false,'charge is toward the camera, never a sideways hop');
      assert.ok(result.before.uHole[2]===0 && result.opening.uHole[2]>0);
      assert.ok(result.opening.uCharge[0]>1 && result.opening.uCharge[0]<result.peak,'hole opens while still lunging');
      assert.ok(result.timings.IMPACT<result.timings.CHARGE);
      assert.equal(result.urls.image,'/laolao-splash.png');
      for(const url of Object.values(result.urls)) assert.ok(fs.existsSync(path.join(product,'ui/assets',url.split('?',1)[0].replace(/^\//,''))),url);
      const noGl = await browser.newPage();
      try {
        await noGl.route('**/*',serve);
        await noGl.addInitScript(()=>{
          const getContext=HTMLCanvasElement.prototype.getContext;
          HTMLCanvasElement.prototype.getContext=function(type,...args){
            if(/^webgl/i.test(type)) return null;
            return getContext.call(this,type,...args);
          };
        });
        await noGl.goto(origin+'/');
        await noGl.addScriptTag({url:origin+'/laolao-splash-fx.js'});
        await bootControlUi(noGl,()=>typeof window.PinkieSplashFx?.supported==='function');
        assert.equal(await noGl.evaluate(()=>window.PinkieSplashFx.supported()),false,'no WebGL');
      } finally { await noGl.close(); }
      return result;
    } finally { await page.close(); }
  } finally { try{await browser?.close();}finally{installed.cleanup();} }
}

// Separately exercise the real production startup controller, with no manually
// stamped owner marker, through installer/bundle + the actual fake gateway.
export async function checkRetainedSplashCold() {
  const installed = installRealControlUi();
  let server,browser,context;
  try {
    server=await startRealUiServer({controlUiDir:installed.controlUiDir,runDir:installed.runDir,ports:[0]});
    assert.notEqual(server.port,18789);
    browser=await launchRealBrowser();
    const opened=await openRealScenePage(browser,server.origin,'home-chat','day',{reducedMotion:'no-preference',initScript:()=>{
      const trace=window.__splashProbe={frames:0,calls:[],impact:0,ready:0,cleared:0};
      const raf=window.requestAnimationFrame.bind(window);
      window.requestAnimationFrame=fn=>raf(t=>{trace.frames++;fn(t);});
      let owned;
      Object.defineProperty(window,'PinkieSplashFx',{configurable:true,get:()=>owned,set:api=>{
        if(!api?.play){owned=api;return;}
        owned={...api,play(options){
          trace.calls.push({frames:trace.frames,legacy:options.host?.dataset.laolaoSplashController,native:options.host?.dataset.laolaoSplashNative||null,retainedFx:/^function play\(/.test(Function.prototype.toString.call(api.play)),reduced:matchMedia('(prefers-reduced-motion: reduce)').matches});
          const callback=options.onImpact;
          const handle=api.play({...options,onImpact:()=>{trace.impact++;callback?.();}});
          handle?.ready.then(()=>trace.ready++,error=>{trace.rejected=String(error)}); if(!handle) trace.declined=true;
          return handle;
        }};
      }});
      window.addEventListener('laolao:splash-cleared',()=>trace.cleared++);
    }});
    ({context}=opened);
    await assertRealPageLoaded(opened.page);
    assert.deepEqual(opened.pageErrors,[]);
    assert.deepEqual(opened.failedRequests,[]);
    const trace=await opened.page.evaluate(()=>window.__splashProbe);
    assert.equal(trace.calls.length,1,'one production startup takeover');
    assert.ok(trace.calls[0].frames>0,'startup must paint before retained FX starts');
    assert.equal(trace.calls[0].legacy,'1','the shared once-only controller marker is set');
    assert.equal(trace.calls[0].retainedFx,true,'production calls the restored FX implementation');
    assert.equal(trace.calls[0].reduced,false,'normal-motion preference is established before cold takeover');
    assert.equal(trace.ready,1,JSON.stringify(trace));
    assert.equal(trace.impact,1);
    assert.equal(trace.cleared,1);
    // In the same real installed page, independently exercise the other
    // supported load order: actual retained script, freshly unclaimed splash
    // markup, already-installed retained FX. No synthetic ownership marker.
    const unclaimed=fragment.replace(' data-laolao-splash-controller="1"','');
    await opened.page.evaluate(markup=>{
      Object.assign(window.__splashProbe,{calls:[],impact:0,ready:0,cleared:0});
      document.body.insertAdjacentHTML('afterbegin',markup);
    },unclaimed);
    await opened.page.addScriptTag({url:server.origin+'/laolao-splash.js'});
    await opened.page.waitForFunction(()=>window.__splashProbe.cleared===1&&!document.querySelector('#laolao-splash'),null,{timeout:35000});
    const retained=await opened.page.evaluate(()=>window.__splashProbe);
    assert.equal(retained.calls.length,1);
    assert.ok(retained.calls[0].frames>0);
    assert.equal(retained.calls[0].legacy,'1');
    assert.equal(retained.calls[0].native,null,'retained controller independently owns its fresh host');
    assert.equal(retained.calls[0].reduced,false);
    assert.equal(retained.calls[0].retainedFx,true);
    assert.equal(retained.ready,1,JSON.stringify(retained));assert.equal(retained.impact,1);assert.equal(retained.cleared,1);
    const hidden=await opened.page.evaluate(async markup=>{
      document.body.insertAdjacentHTML('afterbegin',markup);
      const host=document.querySelector('#laolao-splash');
      let impact=0;
      const handle=window.PinkieSplashFx.play({host,onImpact:()=>impact++});
      if(!handle) throw Error('restored FX did not start');
      await handle.ready;
      Object.defineProperty(document,'hidden',{value:true,configurable:true});
      const originalSetTimeout=window.setTimeout;
      const timers=[];
      window.setTimeout=(callback,delay,...args)=>{timers.push(delay);return originalSetTimeout(callback,delay,...args);};
      let cleanSync=false;
      const start=performance.now();
      try { const done=handle.finish(); cleanSync=!handle.active; await done; }
      finally {window.setTimeout=originalSetTimeout;delete document.hidden;}
      const elapsed=performance.now()-start;
      host.remove();
      const t=window.PinkieSplashFx._test.timings;
      return {impact,cleanSync,active:handle.active,scheduledFallback:timers.includes(t.FINISH+t.EXIT_DELAY+t.IMPACT+t.HOLE+1500),elapsed};
    },unclaimed);
    assert.equal(hidden.impact,1);assert.equal(hidden.cleanSync,true);assert.equal(hidden.active,false);assert.equal(hidden.scheduledFallback,false);
    assert.deepEqual(opened.pageErrors,[]); assert.deepEqual(opened.failedRequests,[]);
    console.log(`retained full-size hidden finish synchronous, no fallback timer; real driver-inclusive elapsed ${hidden.elapsed.toFixed(1)}ms`);
    return {trace,retained,hidden};
  } finally {try {await context?.close();} finally {try{await browser?.close();}finally{try{await server?.close();}finally{installed.cleanup();}}}}
}
