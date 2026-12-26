const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const helper = () => import('./helpers/native-mode-transition.mjs');

test('FX configures the five modes with only shipped assets; the splash has its own module', {timeout: 60_000}, async t => {
  const {nativeFxPage} = await helper();
  const page = await nativeFxPage(t);
  const fx = await page.evaluate(() => {
    const fx = window.PinkieModeTransitionFx;
    return {modes: [...fx.modes].sort(), splash: typeof fx.playSplash, configurations: Object.keys(fx._test.MODES).sort(),
      assets: Object.fromEntries(fx.modes.map(id => [id, Object.values(fx.assetUrls(id))]))};
  });
  assert.deepEqual(fx.modes, ['chat', 'learning', 'project', 'thinking', 'unrestricted']);
  assert.deepEqual(fx.configurations, fx.modes);
  assert.equal(fx.splash, 'undefined', 'cold-start splash lives in its separate module');
  for (const id of fx.modes) {
    assert.equal(fx.assets[id].length, 5, id + ': all five original textures');
    for (const assetUrl of fx.assets[id]) {
      const relative = new URL(assetUrl, 'http://pinkie-fx.test/').pathname.replace(/^\//, '');
      assert.ok(fs.existsSync(path.join(root, 'ui', 'assets', relative)), id + ': ' + relative);
    }
  }
});

test('FX falls back to the old transition when it cannot animate', {timeout: 120_000}, async t => {
  const {nativeFxPage} = await helper();
  const {launchRealBrowser}=await import('./visual/lib/real-harness.mjs');
  const browser=await launchRealBrowser(process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium');
  t.after(()=>browser.close());
  for (const [reason, opts] of [['reduced motion',{reduced:true}],['no WebGL',{noWebgl:true}],['user switch',{setting:'off'}]]) {
    const page=await nativeFxPage(t,{...opts,browser});
    try {
      assert.deepEqual(await page.evaluate(()=>({supported:window.PinkieModeTransitionFx.supported('chat'),play:window.PinkieModeTransitionFx.play({id:'chat'}),overlays:document.querySelectorAll('.laolao-mode-transition--fx').length})),{supported:false,play:null,overlays:0},reason);
    } finally {await page.context().close();}
  }
});

test('fragments and both installers carry the same splash revisions and use native FX', async () => {
  const head = require('./fixtures/shared-ui.cjs').sharedUi({'entries': ['laolao-splash-fx.js', 'laolao-splash.js'], 'assets': ['laolao-splash-mask.png', 'laolao-splash-plate.webp', 'laolao-splash-plate-soft.png', 'laolao-splash-char-soft.png']});
  assert.doesNotMatch(head, /laolao-splash\.css/);
  assert.doesNotMatch(head, /laolao-mode-transition-fx\.(?:js|css)/, 'no duplicate legacy FX owner');
  const {controlStyles}=await import('../tools/study-desk/control-assets.mjs');
  assert.match(await controlStyles('.laolao-mode-transition--fx'),/\.laolao-mode-transition--fx/);
  assert.ok(head.indexOf('laolao-splash-fx.js') < head.indexOf('laolao-splash.js'), 'retained startup FX loads before controller');
});

test('an unavailable or broken FX controller keeps the legacy transition path available', () => {
  const source = read('ui/injections/laolao-mode-switcher.js');
  const fxStart = source.indexOf('fx = window.PinkieModeTransitionFx?.play?.');
  const legacyStart = source.indexOf('const overlay = document.createElement("section")', fxStart);
  assert.ok(fxStart >= 0, 'tries the optional FX controller first');
  assert.ok(legacyStart > fxStart, 'legacy overlay is retained after the FX branch');
  assert.match(source.slice(fxStart, legacyStart), /if \(fx\) \{[\s\S]*await fx\.ready;[\s\S]*await fx\.covered;[\s\S]*return \{overlay: fx\.overlay, fx,/);
  assert.match(source.slice(fxStart, legacyStart + 90), /return new Promise\(\(resolve\) => \{/);
  assert.match(source, /let fx = null;\s*try \{[\s\S]*PinkieModeTransitionFx\?\.play\?\./);
  assert.doesNotMatch(source, /PinkieModeTransitionFx\?\.warm\(mode\.id\)/);
});

test('FX keeps its canvas visible during the controlled leave animation', async () => {
  const {findSkinRules} = await import('./helpers/native-skin-style.mjs');
  const rules = await findSkinRules('.laolao-mode-transition--fx.is-leaving',{property:'opacity'});
  assert.ok(rules.some(rule => rule.decl.opacity === '1'), 'native controlled exit retains opacity 1');
});

test('FX progress and white text reveal use dedicated compositor transforms', {timeout: 60_000}, async t => {
  const {nativeFxPage}=await helper();
  const page=await nativeFxPage(t);
  const result=await page.evaluate(async()=>{
    const api=window.PinkieModeTransitionFx;
    if(!api.supported('project'))throw Error('actual WebGL unavailable');
    const handle=api.play({id:'project',label:'项目',phrases:['准备中'],readyPhrase:'已就绪'});
    try {
      await handle.ready;
      const nodes=['fill-viewport','fill-surface','message--lit-viewport','message--lit','tip'].map(name=>handle.overlay.querySelector('.laolao-mode-transition__'+name));
      return nodes.map(node=>({overflow:getComputedStyle(node).overflow,willChange:getComputedStyle(node).willChange,
        tracks:node.getAnimations().map(animation=>({first:animation.effect.getKeyframes()[0].transform,timing:animation.effect.getTiming()}))}));
    } finally {handle.abort();await handle.done;}
  });
  assert.equal(result[0].overflow,'hidden');
  assert.match(result[1].willChange,/transform/);
  assert.match(result[2].willChange,/transform/);
  for(const [i,node] of result.entries()) {
    const track=node.tracks.find(track=>track.first?.startsWith(i===4?'translateX(':'scaleX('));
    assert.ok(track,'each of the five dedicated elements has a compositor track');
    assert.equal(track.timing.duration,15000);
    assert.equal(track.timing.easing,'linear');
    assert.equal(track.timing.fill,'forwards');
  }
});

test('the shared stage is prepared once, after the splash, and keeps every mode on the GPU', {timeout:120_000}, async t => {
  const {nativeFxPage}=await helper();
  const page=await nativeFxPage(t);
  const r=await page.evaluate(async()=>{
    const api=window.PinkieModeTransitionFx;
    const splash=document.createElement('div');splash.id='laolao-splash';document.body.append(splash);
    const proto=WebGLRenderingContext.prototype;
    const oldProgram=proto.createProgram,oldUpload=proto.texImage2D,oldContext=HTMLCanvasElement.prototype.getContext;
    const counters={contexts:0,programs:0,uploads:0};
    const get=()=>({...counters});
    proto.createProgram=function(...args){counters.programs++;return oldProgram.apply(this,args)};
    proto.texImage2D=function(...args){counters.uploads++;return oldUpload.apply(this,args)};
    HTMLCanvasElement.prototype.getContext=function(type,...args){if(type==='webgl')counters.contexts++;return oldContext.call(this,type,...args)};
    const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
    try{
      document.documentElement.setAttribute('data-laolao-mode','chat');
      if(!api.supported('chat'))throw Error('actual WebGL unavailable');
      const probes=counters.contexts;
      api.warm('project');api.warm('chat');
      await wait(900);
      const during=get();
      splash.remove();window.dispatchEvent(new Event('laolao:splash-cleared'));
      const deadline=Date.now()+12000;
      while(counters.uploads<10&&Date.now()<deadline) await wait(100);
      const warmed=get();
      api.warm('project');await wait(200);
      return {probes,during,warmed,rewarmed:get()};
    }finally{
      splash.remove();proto.createProgram=oldProgram;proto.texImage2D=oldUpload;HTMLCanvasElement.prototype.getContext=oldContext;
    }
  });
  assert.equal(r.during.programs,0,'nothing compiles while the cold-start splash is playing');
  assert.equal(r.warmed.contexts-r.probes,1,'one shared WebGL context for every transition');
  assert.equal(r.warmed.programs,1,'the shader is compiled once');
  assert.equal(r.warmed.uploads,10,'five textures for each warmed mode');
  assert.equal(r.rewarmed.uploads,10,'a prepared mode is not uploaded again');
});

test('the scene clock keeps its pause behavior while progress runs on the compositor', {timeout:60_000}, async t => {
  const {nativeFxPage}=await helper();
  const page=await nativeFxPage(t);
  const r=await page.evaluate(async()=>{
    const api=window.PinkieModeTransitionFx;
    if(!api.supported('project'))throw Error('actual WebGL unavailable');
    let now=1000,id=0;const callbacks=new Map();const raf=window.requestAnimationFrame,caf=window.cancelAnimationFrame,realNow=performance.now;
    window.requestAnimationFrame=fn=>{callbacks.set(++id,fn);return id};window.cancelAnimationFrame=n=>callbacks.delete(n);performance.now=()=>now;
    const handle=api.play({id:'project',label:'项目',phrases:['准备中'],readyPhrase:'已就绪'});
    try{
      await handle.ready;
      let covered=false;handle.covered.then(()=>covered=true,()=>{});
      const advance=async ms=>{now+=ms;const jobs=[...callbacks.values()];callbacks.clear();for(const fn of jobs)fn(now);await Promise.resolve();};
      // A delayed frame advances only 40ms, not 2s; even the project copy
      // (500ms) is still absent. Coverage occurs only after actual frame draws.
      await advance(2000);
      const afterLate={copy:handle.overlay.classList.contains('is-copy-in'),covered};
      for(let i=0;i<11;i++)await advance(40);
      const before500=handle.overlay.classList.contains('is-copy-in');
      await advance(40);
      const after520=handle.overlay.classList.contains('is-copy-in');
      for(let i=0;i<12;i++)await advance(40);
      const after1000=covered;
      const track=handle.overlay.querySelector('.laolao-mode-transition__fill-viewport').getAnimations().find(a=>a.effect.getTiming().duration===15000);
      return {afterLate,before500,after520,after1000,compositor:!!track};
    }finally{handle.abort();await handle.done;window.requestAnimationFrame=raf;window.cancelAnimationFrame=caf;performance.now=realNow;}
  });
  assert.deepEqual(r,{afterLate:{copy:false,covered:false},before500:false,after520:true,after1000:true,compositor:true});
});
