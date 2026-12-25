// Native mode-transition contracts run the actual compiled boot registry, with
// the same local transition textures as Product. The synthetic shell isolates
// the transition clock/GL counters from unrelated chat paint/animation work.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {bootControlUi} from './control-ui-native.mjs';
import {launchRealBrowser} from '../visual/lib/real-harness.mjs';

const assetRoot = fileURLToPath(new URL('../../ui/assets/', import.meta.url));
export async function nativeFxPage(t, {reduced = false, noWebgl = false, setting = null, browser: existing} = {}) {
  const browser = existing || await launchRealBrowser(process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium');
  if (!existing) t.after(() => browser.close());
  const context = await browser.newContext({viewport: {width: 820, height: 640},
    reducedMotion: reduced ? 'reduce' : 'no-preference', serviceWorkers: 'block'});
  t.after(() => context.close());
  const page = await context.newPage();
  // Fixture origin and actual Product textures, not replacement art or a fake
  // transition controller. A lost/no-GL context is injected only by negatives.
  await page.route('http://pinkie-fx.test/**', route => {
    const pathname = new URL(route.request().url()).pathname;
    if (pathname === '/') return route.fulfill({contentType: 'text/html; charset=utf-8',
      body: '<!doctype html><html data-laolao-mode="chat"><head></head><body></body></html>'});
    const asset=path.resolve(assetRoot,pathname.slice(1));
    if(asset.startsWith(path.resolve(assetRoot)+path.sep)&&fs.statSync(asset,{throwIfNoEntry:false})?.isFile())return route.fulfill({path:asset});
    return route.fulfill({status: 404});
  });
  await page.addInitScript(({noWebgl, setting, reduced}) => {
    localStorage.setItem('laolao:active-mode', 'chat');
    // Product motion preference intentionally takes precedence over OS media.
    localStorage.setItem('pinkie.motion.reduce.v1', reduced ? '1' : '0');
    if (setting !== null) localStorage.setItem('laolao:mode-transition-fx', setting);
    if (noWebgl) {
      const real = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function(kind, ...args) {
        return /webgl/.test(kind) ? null : real.call(this, kind, ...args);
      };
    }
  }, {noWebgl, setting, reduced});
  await page.goto('http://pinkie-fx.test/');
  await bootControlUi(page, () => typeof window.PinkieModeTransitionFx?.play === 'function', {inlineStyles: true});
  return page;
}

// The frame driver only substitutes the clock and RAF queue. Native shader,
// canvas painter, asset requests, DOM and CSS remain real.
export async function transitionGuard(page, kind) {
  return page.evaluate(async kind => {
    const api = window.PinkieModeTransitionFx;
    const mode = {id: 'project', label: '项目', phrases: ['准备中'], readyPhrase: '已就绪'};
    const raf = window.requestAnimationFrame, caf = window.cancelAnimationFrame;
    const jobs = new Map(); let serial = 0;
    window.requestAnimationFrame = fn => { jobs.set(++serial, fn); return serial; };
    window.cancelAnimationFrame = id => jobs.delete(id);
    const timer = window.setTimeout, clear = window.clearTimeout;
    let cover,coverId,coverCancelled=false,recordVisibility=false;
    const add=document.addEventListener,remove=document.removeEventListener,visibilityListeners=new Set();
    document.addEventListener=function(type,fn,...args){if(recordVisibility&&type==='visibilitychange')visibilityListeners.add(fn);return add.call(this,type,fn,...args)};
    document.removeEventListener=function(type,fn,...args){if(type==='visibilitychange')visibilityListeners.delete(fn);return remove.call(this,type,fn,...args)};
    // Capture the actual coverage deadline; do not wait wall-clock six seconds
    // or make the transition claim it was covered without a real paint.
    window.setTimeout = (fn, ms, ...args) => {
      const id=timer.call(window, fn, ms, ...args);
      if (ms === 6940) { cover = () => fn(...args);coverId=id; }
      return id;
    };
    window.clearTimeout=id=>{if(id===coverId)coverCancelled=true;return clear.call(window,id)};
    let handle;
    try {
      if (!api.supported('project')) throw Error('real WebGL unavailable');
      recordVisibility=true;handle = api.play(mode);recordVisibility=false;
      const listenerBefore=visibilityListeners.size;
      if (!handle) throw Error('native transition did not start');
      const covered = handle.covered.then(() => 'covered', () => 'rejected');
      await handle.ready;
      const overlay = handle.overlay, gl = overlay.querySelector('.laolao-mode-transition__gl');
      if (kind === 'contextloss') {
        gl.dispatchEvent(new Event('webglcontextlost', {cancelable: true}));
        const callbacks = [...jobs.values()]; jobs.clear();
        for (const fn of callbacks) fn(performance.now() + 16);
      } else if (kind === 'hidden') {
        Object.defineProperty(document, 'hidden', {configurable: true, get: () => true});
        document.dispatchEvent(new Event('visibilitychange'));
      } else if (kind === 'coverage-timeout') {
        if (!cover) throw Error('coverage deadline not registered');
        cover();
      } else throw Error('unknown guard');
      const result = await covered;
      await handle.done;
      // A second visibility event must not recreate an overlay.
      document.dispatchEvent(new Event('visibilitychange'));
      return {result, removed: !overlay.isConnected, count: document.querySelectorAll('.laolao-mode-transition--fx').length,listenerBefore,listenerAfter:visibilityListeners.size,coverCancelled};
    } finally {
      handle?.abort();
      delete document.hidden;
      window.requestAnimationFrame = raf; window.cancelAnimationFrame = caf;
      window.setTimeout = timer; window.clearTimeout = clear;
      document.addEventListener=add;document.removeEventListener=remove;
    }
  }, kind);
}

export async function assertNativeFxHandoff(t) {
  const page=await nativeFxPage(t);
  const state=await page.evaluate(async()=>{
    const api=window.PinkieModeTransitionFx;
    if(!api.supported('project'))throw Error('actual WebGL unavailable');
    const raf=window.requestAnimationFrame,caf=window.cancelAnimationFrame,realNow=performance.now;
    const jobs=new Map();let id=0,now=1000;
    window.requestAnimationFrame=fn=>{jobs.set(++id,fn);return id};
    window.cancelAnimationFrame=n=>jobs.delete(n);performance.now=()=>now;
    const tick=async n=>{for(let i=0;i<n;i++){now+=40;const callbacks=[...jobs.values()];jobs.clear();for(const callback of callbacks)callback(now);await Promise.resolve();}};
    const mode={id:'project',label:'项目',phrases:['准备中'],readyPhrase:'已就绪'};
    let first,second;
    try{
      let release,ready=false;
      const hold=new Promise(resolve=>release=resolve);
      first=api.play(mode,{hold,intro:100});first.ready.then(()=>ready=true,()=>{});
      // Native controller may load all five textures under the outgoing score:
      // neither readiness nor mounting is allowed before the cue.
      await new Promise(resolve=>setTimeout(resolve,100));
      const beforeCue={mounted:first.overlay.isConnected,ready};
      release();await first.ready;
      await tick(7);const introBefore=first.overlay.classList.contains('is-copy-in');
      await tick(1);const introAfter=first.overlay.classList.contains('is-copy-in');
      first.abort();await first.done;
      second=api.play(mode);await second.ready;
      await tick(12);const normalBefore=second.overlay.classList.contains('is-copy-in');
      await tick(1);const normalAfter=second.overlay.classList.contains('is-copy-in');
      second.abort();await second.done;
      return {beforeCue,introBefore,introAfter,normalBefore,normalAfter,removed:!first.overlay.isConnected&&!second.overlay.isConnected};
    } finally {first?.abort();second?.abort();window.requestAnimationFrame=raf;window.cancelAnimationFrame=caf;performance.now=realNow;}
  });
  assert.deepEqual(state,{beforeCue:{mounted:false,ready:false},introBefore:false,introAfter:true,normalBefore:false,normalAfter:true,removed:true});
}
