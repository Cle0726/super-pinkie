// Native rest parity on the real installed control UI. The fake server and
// per-page preference storage are isolated. Only the registered rest hook's
// frame clock is synthetic; no actual hardware inspection is needed.
import './visual/lib/empty-upstream-env.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  REPO_ROOT, assertRealPageLoaded, installRealControlUi, launchRealBrowser,
  openRealScenePage, startRealUiServer,
} from './visual/lib/real-harness.mjs';

const initScript = () => {
  // Capture the real registration while still forwarding every module to quiet.
  // This is fixture-only; the installed runtime's methods remain unmodified.
  const key = Symbol.for('test.native-rest.hooks');
  let quiet;
  Object.defineProperty(window, '__pinkieQuiet', {
    configurable: true,
    get: () => quiet,
    set(value) {
      if (!value) { quiet = value; return; }
      quiet = Object.create(value);
      Object.defineProperty(quiet, 'register', {
        value(name, hooks) {
          if (name === 'rest') window[key] = hooks;
          return value.register(name, hooks);
        },
      });
    },
  });
};

test('installed native rest preserves legacy consumers, wake gates and auto-ease hysteresis', {timeout: 180000}, async t => {
  const ui = installRealControlUi({repoRoot: REPO_ROOT});
  t.after(() => ui.cleanup());
  const server = await startRealUiServer({controlUiDir: ui.controlUiDir, repoRoot: REPO_ROOT, runDir: ui.runDir});
  t.after(() => server.close());
  const browser = await launchRealBrowser();
  t.after(() => browser.close());
  for (const theme of ['day', 'night']) await t.test(theme, async () => {
    const {context, page, pageErrors, failedRequests} = await openRealScenePage(
      browser, server.origin, 'long-conversation', theme, {initScript},
    );
    try {
      await assertRealPageLoaded(page);
      await page.waitForFunction(() => !!window.__pinkieRest && !document.getElementById('laolao-splash'));
      const data = await page.evaluate(async () => {
        const R = window.__pinkieRest, T = window.PinkieTuning, M = window.__pinkieMotion;
        const hooks = window[Symbol.for('test.native-rest.hooks')];
        const root = document.documentElement;
        const prevReduce = M.reduce, prevAuto = T.auto, prevLevel = T.level;
        const saved = localStorage.getItem('pinkie.tuning.v1');
        const focusOwn = Object.getOwnPropertyDescriptor(document, 'hasFocus');
        const hiddenOwn = Object.getOwnPropertyDescriptor(document, 'hidden');
        const raf = window.requestAnimationFrame;
        const buddy = window.__pinkieBuddy;
        const perfOwn = Object.getOwnPropertyDescriptor(performance,'now');
        const originalNow = performance.now.bind(performance);
        const say = [], events = [], flags = [], gating = [], levels = [], hardwareReads = [];
        let focused = true, hidden = false, syntheticFrame = null, frameTime = originalNow()+600000;
        const onRest = e => events.push([e.detail.away, e.detail.rest]);
        const state = () => [R.away,R.rest,root.hasAttribute('data-pinkie-away'),root.hasAttribute('data-pinkie-rest')];
        const mark = () => flags.push(state());
        const manualRaf = fn => { syntheticFrame = fn; return 1000000000; };
        const feed = (count, gap) => {
          for (let i=0; i<count; i++) {
            const run = syntheticFrame;
            if (!run) return false;
            syntheticFrame = null; frameTime += gap; run(frameTime);
          }
          return true;
        };
        // The legacy rest regression forbids hardware probes. Instrument the actual
        // native callbacks only while executing a stable evaluate and one frame;
        // no real values are read, and unrelated app callbacks remain untouched.
        const guardHardware = callback => {
          const restore=[];
          const deny = name => { hardwareReads.push(name); throw Error('rest hardware probe: '+name); };
          const replace = (obj,key,descriptor) => {
            const previous=Object.getOwnPropertyDescriptor(obj,key);
            Object.defineProperty(obj,key,{configurable:true,...descriptor});
            restore.push(()=>previous ? Object.defineProperty(obj,key,previous) : delete obj[key]);
          };
          try {
            for(const name of ['hardwareConcurrency','deviceMemory','gpu','getBattery']){
              replace(navigator,name,{get:()=>deny(name)});
            }
            replace(window,'matchMedia',{value:()=>deny('matchMedia')});
            for(const ctor of [window.WebGLRenderingContext,window.WebGL2RenderingContext]){
              if(!ctor?.prototype) continue;
              const proto=ctor.prototype, extension=proto.getExtension;
              if(typeof extension!=='function')continue;
              replace(proto,'getExtension',{value:function(name,...args){
                if(String(name).toLowerCase()==='webgl_debug_renderer_info')return deny('WEBGL_debug_renderer_info');
                return Reflect.apply(extension,this,[name,...args]);
              }});
            }
            callback();
          } finally {
            for(const reset of restore.reverse()) reset();
          }
        };
        let loop, once, late, created;
        try {
          Object.defineProperty(performance,'now',{configurable:true,value:()=>originalNow()+600000});
          Object.defineProperty(document,'hasFocus',{configurable:true,value:()=>focused});
          Object.defineProperty(document,'hidden',{configurable:true,get:()=>hidden});
          M.set(false); T.setLevel('standard'); T.setAuto(true);
          if (buddy) {
            const sink=Object.create(buddy);
            Object.defineProperty(sink,'say',{value:text=>say.push(text)});
            window.__pinkieBuddy=sink;
          }
          root.removeAttribute('data-laolao-mode-pending');
          root.removeAttribute('data-pinkie-running');
          window.addEventListener('pinkie:rest-change',onRest);
          // Gates and strict 20s / 30s / 5min boundaries use the existing debug clock.
          R.wake(); guardHardware(()=>R._evaluate()); mark();
          focused=false; window.dispatchEvent(new Event('blur'));
          R._clock.blurredFor=19000;R._clock.runEndedFor=19000;R._evaluate();mark();
          R._clock.blurredFor=21000;R._evaluate();mark();
          R._clock.runEndedFor=31000;R._evaluate();mark();
          focused=true;window.dispatchEvent(new Event('focus'));mark();
          R._clock.idleFor=299000;R._clock.runEndedFor=31000;R._evaluate();mark();
          R._clock.idleFor=301000;R._evaluate();mark();
          root.setAttribute('data-pinkie-running','1');await Promise.resolve();R._evaluate();mark();
          root.removeAttribute('data-pinkie-running');await Promise.resolve();R._evaluate();mark();
          R._clock.runEndedFor=31000;R._evaluate();mark();
          window.dispatchEvent(new Event('pointermove'));mark();
          R._clock.idleFor=10000;R._evaluate();mark();

          // Actual Web Animations API, not a handwritten fake DOM.
          created=document.createElement('span');document.body.appendChild(created);
          loop=created.animate([{opacity:1},{opacity:.5}],{duration:120000,iterations:Infinity});
          once=created.animate([{opacity:1},{opacity:.5}],{duration:120000,iterations:1});
          R._clock.idleFor=301000;R._clock.runEndedFor=31000;R._evaluate();
          const pausedInitial=[loop.playState,once.playState];
          late=created.animate([{opacity:1},{opacity:.5}],{duration:120000,iterations:Infinity});
          R._evaluate();const pausedLate=late.playState;
          R.wake();const resumed=[loop.playState,late.playState,R.inspect().pausedLoops];
          loop.cancel(); once.cancel(); late.cancel(); created.remove();

          const checkGate=()=>{R.wake();R._clock.idleFor=301000;R._clock.runEndedFor=31000;R._evaluate();gating.push(state());};
          M.set(true);checkGate();M.set(false);
          hidden=true;checkGate();hidden=false;
          const splash=document.createElement('div');splash.id='laolao-splash';document.body.append(splash);
          checkGate();splash.remove();
          root.setAttribute('data-laolao-mode-pending','1');checkGate();root.removeAttribute('data-laolao-mode-pending');
          R.wake();

          // Exercise production quiet suspend/resume and the exact native frame callback.
          // The whole synthetic sequence is synchronous: no other browser callback uses
          // the injected RAF sink, and the original scheduler is restored in finally.
          hooks.suspend(); window.requestAnimationFrame=manualRaf;
          focused=false;hooks.resume();const noBackgroundFrame=!syntheticFrame;
          focused=true;window.dispatchEvent(new Event('focus'));
          const resumedFrame=!!syntheticFrame;
          guardHardware(()=>feed(1,16));guardHardware(()=>feed(1,200));feed(51,200);levels.push(R.level);
          feed(26,200);levels.push(R.level);
          const firstEase={...T.easing};
          const storedBefore=localStorage.getItem('pinkie.tuning.v1');
          feed(78,200);levels.push(R.level);
          const secondEase={...T.easing};
          feed(200,200);levels.push(R.level);
          feed(Math.ceil(66000/16),16);levels.push(R.level);
          feed(Math.ceil(66000/16),16);levels.push(R.level);
          const calmEase={...T.easing};
          const storageUnchanged=storedBefore===localStorage.getItem('pinkie.tuning.v1');
          for(let i=0;i<12;i++){feed(1,2000);feed(190,16);}const isolatedHitches=R.level;
          feed(120,200);const beforeOff=R.level;T.setAuto(false);const afterOff=R.level;
          feed(200,200);const staysOff=R.level;
          T.setAuto(true);feed(78,200);const beforeMax=R.level;T.setLevel('max');const afterMax=R.level;
          return {
            native:window.Pinkie?.rest===R, frozen:Object.isFrozen(R),
            legacyTag:!!document.querySelector('script[src*="laolao-rest.js"]'),
            registered:window.__pinkieQuiet.list().some(x=>x.name==='rest'&&!x.suspended),
            hasConsumers:!!buddy?.say && !!window.__pinkieBuddyRig && !!window.__pinkiePower,
            flags,events,gating,hardwareReads,pausedInitial,pausedLate,resumed,noBackgroundFrame,resumedFrame,
            levels,firstEase,secondEase,calmEase,storageUnchanged,isolatedHitches,beforeOff,afterOff,staysOff,beforeMax,afterMax,say,
          };
        } finally {
          hooks?.suspend();
          window.requestAnimationFrame=raf;
          if (focusOwn) Object.defineProperty(document,'hasFocus',focusOwn);else delete document.hasFocus;
          if (hiddenOwn) Object.defineProperty(document,'hidden',hiddenOwn);else delete document.hidden;
          if(buddy) window.__pinkieBuddy=buddy;
          if(perfOwn)Object.defineProperty(performance,'now',perfOwn);else delete performance.now;
          window.removeEventListener('pinkie:rest-change',onRest);
          loop?.cancel();once?.cancel();late?.cancel();created?.remove();
          T.setLevel(prevLevel);T.setAuto(prevAuto);M.set(prevReduce);R.wake();hooks?.resume();
          if(saved===null)localStorage.removeItem('pinkie.tuning.v1');else localStorage.setItem('pinkie.tuning.v1',saved);
        }
      });
      t.diagnostic(JSON.stringify(data));
      assert.equal(data.native,true);assert.equal(data.frozen,true);assert.equal(data.legacyTag,false);
      assert.equal(data.registered,true);assert.equal(data.hasConsumers,true);
      const awake=[false,false,false,false],away=[true,false,true,false],rest=[true,true,true,true];
      assert.deepEqual(data.flags,[awake,awake,away,rest,awake,awake,rest,away,away,rest,awake,awake]);
      assert.deepEqual(data.gating,[awake,awake,awake,awake]);
      assert.deepEqual(data.events.slice(0,3),[[true,false],[true,true],[false,false]]);
      assert.deepEqual(data.hardwareReads,[]);
      assert.deepEqual(data.pausedInitial,['paused','running']);
      assert.equal(data.pausedLate,'paused');assert.deepEqual(data.resumed,['running','running',0]);
      assert.equal(data.noBackgroundFrame,true);assert.equal(data.resumedFrame,true);
      assert.deepEqual(data.levels,[0,1,2,2,1,0]);
      assert.deepEqual(data.firstEase,{'effects.ambientFps':20,'render.pixelRatio':'low'});
      assert.equal(data.secondEase['effects.particles'],.5);assert.deepEqual(data.calmEase,{});
      assert.equal(data.storageUnchanged,true);assert.equal(data.isolatedHitches,0);
      assert.deepEqual([data.beforeOff,data.afterOff,data.staysOff,data.beforeMax,data.afterMax],[1,0,0,1,0]);
      assert.equal(data.say.length,1);assert.match(data.say[0],/进阶调节/);
      assert.deepEqual(pageErrors,[]);assert.deepEqual(failedRequests,[]);
    } finally {await context.close();}
  });
});
