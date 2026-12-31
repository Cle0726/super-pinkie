// 进阶调节: one versioned config, defaults locked to today's constants.
// Browser proof that each control changes behaviour: tools/power-settings/e2e.mjs.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = (rel) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');

let fixture;
test.after(async()=>{await fixture?.close();});
async function tuningFixture() {
  return fixture ??= (await import('./helpers/native-power-settings.mjs')).nativeTuningFixture();
}
async function nativeTuning(callback, options) {
  return (await tuningFixture())(callback, options);
}
let untouched;
function untouchedTuning() {
  return untouched ??= nativeTuning(() => {
    const T = window.PinkieTuning;
    return {
      stored: localStorage.getItem(T.KEY), level: T.level, overrides: T.overrides,
      defaults: T.DEFAULTS, snapshot: T.snapshot(), standardKeys: Object.keys(T.PRESETS.standard),
      fallback: T.get('history.maxChars', 12345),
      withoutFallback: Object.fromEntries(Object.keys(T.DEFAULTS).map(key => [key, T.get(key)])),
    };
  });
}

// Each key, the script that reads it, and the constant that script uses today.
const WIRING = [
  ['history.liveWindow', 'laolao-resume.js', /const LIVE_MESSAGE_WINDOW = (\d+);/, /tuned\("history\.liveWindow", LIVE_MESSAGE_WINDOW\)/],
  ['history.pageSize', 'laolao-resume.js', /const HISTORY_PAGE_SIZE = (\d+);/, /tuned\("history\.pageSize", HISTORY_PAGE_SIZE\)/],
  ['history.scanPages', 'laolao-resume.js', /const HISTORY_MAX_SCAN_PAGES = (\d+);/, /tuned\("history\.scanPages", HISTORY_MAX_SCAN_PAGES\)/],
  ['history.maxChars', 'laolao-resume.js', /const HISTORY_MAX_CHARS = (\d+);/, /tuned\("history\.maxChars", HISTORY_MAX_CHARS\)/],
  ['process.maxCards', 'laolao-process-card.js', /const MAX_CARDS = (\d+);/, /tuned\("process\.maxCards", MAX_CARDS\)/],
  ['process.maxText', 'laolao-process-card.js', /const MAX_TEXT = (\d+);/, /tuned\("process\.maxText", MAX_TEXT\)/],
];

test('a fresh profile stores nothing and every value is the script\'s own constant', async () => {
  const t = await untouchedTuning();
  assert.equal(t.stored, null, 'loading writes nothing');
  assert.equal(t.level, 'standard');
  assert.deepEqual(t.overrides, {});
  assert.deepEqual(t.snapshot, t.defaults);
  assert.deepEqual(t.withoutFallback, t.defaults);
  assert.equal(t.fallback, 12345, 'the caller fallback wins on standard');
  assert.deepEqual(t.standardKeys, [], 'the standard level is empty');
});

test('DEFAULTS equal the constants each script used before 进阶调节, and each script reads its key', {timeout:60000}, async () => {
  const {defaults: DEFAULTS} = await untouchedTuning();
  assert.equal(DEFAULTS["warmup.idleRoutes"], 3);
  assert.equal(DEFAULTS["warmup.maxRoutes"], 8);
  for (const [key, file, constant, wiring] of WIRING) {
    const source = read(`ui/injections/${file}`);
    const value = Number(constant.exec(source)?.[1]);
    assert.equal(DEFAULTS[key], value, `${key} default vs ${file}`);
    assert.match(source, wiring, `${file} reads ${key}`);
  }
  const companion = read('ui/injections/laolao-companion.js');
  assert.equal(DEFAULTS['effects.ambientFps'], 30);
  assert.match(companion, /tuned\("effects\.ambientFps", 30\)/);
  assert.match(companion, /Math\.max\(1,\s*Math\.min\(12,\s*tuned\("effects\.ambientFps",\s*30\)\)\)/, 'ambient caps standard fps at 12 while keeping lower presets');
  assert.equal(DEFAULTS['effects.particles'], 1);
  for (const n of [4, 16, 7, 26, 34]) assert.match(companion, new RegExp(`density\\((?:send \\? 4 : 16|${n})\\)`));
  assert.match(companion, /pick === "standard" \? \(soft \? 1 : Math\.min\(1\.5, devicePixelRatio \|\| 1\)\)/, 'standard keeps the ambient resolution rule');
  assert.equal(DEFAULTS['ink.scale'], 1);
  // Exercise both actual native sample caps and per-canvas DPR, rather than
  // checking implementation spelling in the legacy IIFE.
  const {withNativeLaser} = await import('./helpers/native-laser-fixture.mjs');
  await withNativeLaser(async page => {
    const result = await page.evaluate(() => {
      const l = window.__laolaoLaser, tuning = window.PinkieTuning;
      const emit = (event,x=0) => window.dispatchEvent(new PointerEvent(event,{clientX:x,clientY:100,button:0}));
      const results = [];
      for (const scale of [1,0.5,2]) {
        tuning.set('ink.scale',scale);
        l.off(); l.setTool('laser');l.on();
        for(let i=0;i<1000;i++)emit('pointermove',i*2);
        const trail=l.trailPoints();
        l.setTool('pen'); emit('pointerdown');
        for(let i=1;i<2600;i++)emit('pointermove',i*2);
        emit('pointerup');
        results.push({trail,stroke:l.strokePoints().at(-1)});
      }
      return {results,ratio:document.getElementById('pinkie-laser-canvas').width/innerWidth};
    });
    assert.deepEqual(result,{results:[{trail:480,stroke:1200},{trail:240,stroke:600},{trail:960,stroke:2400}],ratio:2.5});
  });
  const buddy = read('ui/injections/laolao-buddy-rig.js');
  assert.match(buddy, /PinkieTuning\.pixelRatio\(2\) : Math\.min\(2, window\.devicePixelRatio \|\| 1\)/);
  // The retired CLE renderer reads the real native tuning bridge on each
  // construction. Exercise the shipped Three renderer/backing canvas at DPR 3,
  // not a string containing a former fallback expression.
  const {openNativeCleStage}=await import('./helpers/native-cle-stage-fixture.mjs');
  const browser=await (await tuningFixture()).getBrowser();
  const page=await openNativeCleStage(browser,{mode:'project',webgl:true,deviceScaleFactor:3});
  try {
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    const actual=await page.evaluate(async()=>{
      const tuning=window.PinkieTuning, make=window.Pinkie.cleStage.createSpaceFactory();
      const values=[];
      for(const pick of ['standard','native','low']){
        tuning.set('render.pixelRatio',pick);
        const host=document.createElement('div');host.style.cssText='width:120px;height:64px;position:relative';document.body.append(host);
        let space;
        try {
          space=await make(host,{count:60,manual:true,interactive:false,doc:document,win:window});
          if(!space?.renderer)throw Error('native CLE renderer was not created');
          values.push([tuning.pixelRatio(2),space.renderer.getPixelRatio(),space.renderer.domElement.width,space.renderer.domElement.height]);
        } finally {space?.dispose();host.remove();}
      }
      return {dpr:devicePixelRatio,values};
    });
    assert.deepEqual(actual,{dpr:3,values:[[2,2,240,128],[3,3,360,192],[1,1,120,64]]});
    assert.deepEqual(errors,[]);
  } finally {await page.close();}
  const card = read('ui/injections/laolao-process-card.js');
  assert.match(card, /pixelRatio\(Infinity\) : devicePixelRatio/, 'confetti keeps the full screen density by default');
  assert.match(card, /Math\.round\(22 \* tuned\("effects\.particles", 1\)\)/);
});

test('pixelRatio: standard keeps each canvas cap, native uses the screen, low is 1×', async () => {
  const pixels = await nativeTuning(() => {
    const T = window.PinkieTuning;
    const standard = [T.pixelRatio(2), T.pixelRatio(2.5), T.pixelRatio(Infinity)];
    T.set('render.pixelRatio', 'native');
    const native = T.pixelRatio(2);
    T.set('render.pixelRatio', 'low');
    return {standard, native, low: T.pixelRatio(2)};
  }, {deviceScaleFactor: 3});
  assert.deepEqual(pixels, {standard: [2, 2.5, 3], native: 3, low: 1});
  assert.equal(await nativeTuning(() => window.PinkieTuning.pixelRatio(2)), 1);
});

test('levels, single overrides, persistence and reset', async () => {
  const t = await nativeTuning(() => {
    const T = window.PinkieTuning;
    const events = [];
    window.addEventListener('pinkie:tuning-change', ({type, detail}) => events.push({type, detail}));
    T.setLevel('max');
    const max = [T.get('history.liveWindow', 512), T.get('history.maxChars', 240000), T.get('history.pageSize')];
    const stored = JSON.parse(localStorage.getItem(T.KEY));
    const maxEvent = events.at(-1);
    const set = T.set('history.liveWindow', 256);
    const value = T.get('history.liveWindow');
    const overrides = T.overrides;
    const drop = T.set('history.liveWindow', 2000);
    const afterDrop = T.overrides;
    const invalid = [T.set('history.liveWindow', 99999), T.set('made.up', 1)];
    T.setLevel('saver');
    const saver = T.get('effects.ambientFps', 30);
    T.set('effects.ambientFps', 60);
    T.setLevel('standard');
    const afterLevel = T.overrides;
    T.set('process.maxText', 50000);
    T.reset();
    return {max, stored, maxEvent, set, value, overrides, drop, afterDrop, invalid, saver, afterLevel,
      resetStorage: localStorage.getItem(T.KEY), resetFallback: T.get('process.maxText', 8000)};
  });
  assert.deepEqual(t.max, [2000, 500000, 500], 'presets stay within the gateway character and page maxima');
  assert.deepEqual(t.stored, {version: 1, level: 'max', values: {}});
  assert.equal(t.maxEvent.type, 'pinkie:tuning-change');
  assert.ok(t.maxEvent.detail.keys.includes('history.liveWindow'));
  assert.deepEqual([t.set, t.value, t.overrides], [true, 256, {'history.liveWindow': 256}]);
  assert.deepEqual([t.drop, t.afterDrop], [true, {}], 'picking the level value drops the override');
  assert.deepEqual(t.invalid, [false, false], 'values outside the offered options are refused');
  assert.equal(t.saver, 20);
  assert.deepEqual(t.afterLevel, {}, 'a new level clears hand-made changes');
  assert.equal(t.resetStorage, null, 'reset removes the key entirely');
  assert.equal(t.resetFallback, 8000);
});

test('stored config is validated, versioned and followed across windows', async () => {
  const bad = await nativeTuning(() => window.PinkieTuning.level,
    {storedTuning: JSON.stringify({version: 2, level: 'max', values: {}})});
  assert.equal(bad, 'standard', 'another version is ignored');
  assert.equal(await nativeTuning(() => window.PinkieTuning.level, {storedTuning:'{not json'}), 'standard');
  const mixed = await nativeTuning(() => {
    const T = window.PinkieTuning;
    return {level: T.level, overrides: T.overrides};
  }, {storedTuning: JSON.stringify({version: 1, level: 'saver', values: {'history.pageSize': 500, 'history.maxChars': 7, other: 1}})});
  assert.deepEqual(mixed, {level: 'saver', overrides: {'history.pageSize': 500}}, 'unknown keys and values are dropped');

  const crossWindow = await nativeTuning(async () => {
    const T = window.PinkieTuning;
    const frame = document.createElement('iframe');
    document.body.append(frame);
    const event = new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(Error('tuning did not follow the other window')), 3000);
      window.addEventListener('pinkie:tuning-change', ({type, detail}) => {
        clearTimeout(timeout); resolve({type, detail});
      }, {once: true});
    });
    frame.contentWindow.localStorage.setItem(T.KEY, JSON.stringify({version: 1, level: 'max', values: {}}));
    return {event: await event, level: T.level};
  });
  assert.equal(crossWindow.level, 'max');
  assert.equal(crossWindow.event.type, 'pinkie:tuning-change');
  assert.ok(crossWindow.event.detail.keys.includes('history.liveWindow'));
});

test('nothing decides by hardware: no GPU, memory, core or OS-flag reads', async () => {
  const {nativePowerSnapshot}=await import('./helpers/native-power-settings.mjs');
  assert.deepEqual((await nativePowerSnapshot(await (await tuningFixture()).getBrowser())).reads,[],'actual native store operations and dialog open must not probe hardware');
});

test('the parser-time safeguards remain synchronous and native owns the config and dialog', async () => {
  const head = read('ui/injections/laolao-head.fragment.html');
  const scripts = [...head.matchAll(/<script[^>]*src="\/([^"?]+)/g)].map((m) => m[1]);
  // Metre's skin switch and quiet scheduler must also run before the first frame.
  assert.deepEqual(scripts.slice(0, 4), ['laolao-night.js', 'laolao-dom-watch.js', 'laolao-motion-preference.js',
    'laolao-quiet.js']);
  assert.doesNotMatch(head.split('laolao-quiet.js')[0], /\b(?:defer|async)\b|type="module"/);
  assert.ok(!scripts.includes('laolao-metre-skin.js'),'native parser owns first-frame Metre skin');
  const {assertMetreSkinColdParser}=await import('./helpers/native-metre-skin-cold.mjs');
  await assertMetreSkinColdParser();
  assert.ok(!scripts.includes('laolao-tuning.js'),'the native owner is no longer shadowed by the product injection');
  assert.doesNotMatch(read('ui/injections/regions.json'),/laolao-tuning\.js/);
  assert.ok(!scripts.includes('laolao-power-settings.js'),'retired dialog script must not be loaded');
  assert.ok(scripts.includes('laolao-settings-user.js'),'retained settings page remains registered');
  assert.doesNotMatch(head,/laolao-power-settings\.css/, 'retired stylesheet is not registered twice');
  assert.doesNotMatch(read('ui/injections/regions.json'),/laolao-power-settings\.css/);
  const {controlStyles}=await import('../tools/study-desk/control-assets.mjs');
  await controlStyles('#pinkie-power','.pinkie-power__close','.pinkie-power__reset','#pinkie-power-entry');
  const {nativePowerSnapshot}=await import('./helpers/native-power-settings.mjs');
  assert.deepEqual((await nativePowerSnapshot(await (await tuningFixture()).getBrowser())).levelIds,['saver','standard','max']);
});

test('the page is easy to find and owns no second motion switch', async () => {
  const {nativePowerSnapshot}=await import('./helpers/native-power-settings.mjs');
  const power=await nativePowerSnapshot(await (await tuningFixture()).getBrowser());
  assert.equal(power.railOwner,true,'entry lives in the workspace rail');
  assert.equal(power.railFollowsRoundtable,true,'right under 灵感圆桌');
  assert.deepEqual(power.polls,[1500],'one native 1500ms rail poll registration');
  assert.deepEqual(power.observers,[],'power mount does not start a raw subtree observer');
  assert.equal(power.reattached,true,'native rail recovers after the rail is replaced');
  assert.match(read('ui/injections/laolao-companion.js'), /item\("power", "进阶调节", \(\) => window\.__pinkiePower\.open\(\)/);
  assert.equal(power.motionChanged,true,'motion goes through the existing switch');
  assert.deepEqual(power.motionCalls,[power.motionValue],'actual first choice invokes exactly the existing motion setter');
  assert.deepEqual(power.directMotionWrites,[],'dialog never bypasses the motion setter to write storage');
  assert.equal(power.ambientSaved,true,'氛围 shares the 小碧琪 menu preference');
  for (const name of ['buddy-chat-sleepy', 'buddy-chat-rest', 'buddy-unrestricted-happy', 'buddy-chat-happy']) {
    assert.ok(fs.existsSync(path.join(__dirname, '..', `ui/assets/laolao-pinkie-${name}.png`)), name);
  }
  const keys=power.groups.filter(r=>r.key).map(r=>r.key).sort();
  assert.deepEqual(keys,Object.keys((await untouchedTuning()).defaults).sort());
});

test('K6 native ownership: an existing dialog owner is not overwritten and no duplicate UI is created', async () => {
  const {nativePowerPage}=await import('./helpers/native-power-settings.mjs');
  const browser=await (await tuningFixture()).getBrowser();
  const {context,page,pageErrors}=await nativePowerPage(browser,{priorOwner:true});
  try{
    await page.waitForTimeout(1600); // One native rail poll interval must also defer to the existing owner.
    assert.deepEqual(await page.evaluate(()=>({same:window.__pinkiePower===window[Symbol.for('test.power.owner')],entry:!!document.getElementById('pinkie-power-entry'),dialog:!!document.getElementById('pinkie-power'),polls:window[Symbol.for('test.power.probes')].polls,observers:window[Symbol.for('test.power.probes')].observers})),{same:true,entry:false,dialog:false,polls:[],observers:[]});
    assert.deepEqual(pageErrors,[]);
  }finally{await context.close();}
});

test('installed native tuning reaches the first reader with saved settings even on a slow entry load', {timeout:120_000}, async t => {
  const h = await import('./visual/lib/real-harness.mjs');
  const browser = await (await tuningFixture()).getBrowser();
  const ui = h.installRealControlUi({repoRoot: h.REPO_ROOT});
  let server;
  try {
    server = await h.startRealUiServer({repoRoot:h.REPO_ROOT,controlUiDir:ui.controlUiDir,runDir:ui.runDir,ports:[0]});
    for (const {theme, width} of [{theme:'day',width:1280},{theme:'night',width:390}]) {
      await t.test(`${theme} / ${width}px`, async () => {
        let delayed = 0;
        // Delay only the actual compiled entry response. Do not replace its
        // source or the retained scripts; they run in the installed document.
        const slowBrowser = {async newContext(options) {
          const context = await browser.newContext({...options,viewport:{...options.viewport,width}});
          await context.route('**/assets/index-*.js', async route => {
            delayed++;
            await new Promise(resolve => setTimeout(resolve, 250));
            await route.continue();
          });
          return context;
        }};
        const {context,page,pageErrors,failedRequests} = await h.openRealScenePage(
          slowBrowser, server.origin, 'long-conversation', theme, {
            deviceScaleFactor: 2,
            initScript: () => {
              const state = window[Symbol.for('test.native-tuning-first-use')] = {loads: [], history: []};
              const key = 'pinkie.tuning.v1';
              const config = JSON.stringify({version: 1, level:'saver', values:{'history.pageSize':128, 'ink.scale':3}, auto:true});
              const clear = Storage.prototype.clear;
              const seed = () => localStorage.setItem(key, config);
              // Init script order is unspecified. Seed before parsing whether or
              // not the shared visual test fixture clears storage after this init.
              seed();
              Storage.prototype.clear = function () {
                const result = Reflect.apply(clear, this, arguments);
                if (this === localStorage) seed();
                return result;
              };
              window.addEventListener('DOMContentLoaded', () => {Storage.prototype.clear = clear;}, {once:true});
              document.addEventListener('load', ({target}) => {
                if (target?.tagName !== 'SCRIPT' || !target.src) return;
                const asset = new URL(target.src).pathname.split('/').at(-1);
                if (!/^(?:index-[\w-]+|laolao-(?:resume|process-card|laser-pointer|buddy-rig|companion))\.js$/.test(asset)) return;
                const tuning = window.PinkieTuning;
                state.loads.push({asset, native:!!tuning && window.Pinkie?.tuning===tuning, level:tuning?.level,
                  ink:tuning?.num('ink.scale',1)});
              }, true);
              const parse = JSON.parse;
              JSON.parse = function (...args) {
                const frame = Reflect.apply(parse, this, args);
                if (frame?.type==='req' && frame.method==='chat.history' && frame.params?.maxChars) {
                  state.history.push([frame.params.limit, frame.params.maxChars]);
                }
                return frame;
              };
            },
          },
        );
        try {
          await h.assertRealPageLoaded(page);
          await page.waitForFunction(() => window[Symbol.for('test.native-tuning-first-use')].history.length>0);
          const data = await page.evaluate(() => {
            const {loads,history} = window[Symbol.for('test.native-tuning-first-use')];
            const T = window.PinkieTuning;
            const L = window.__laolaoLaser;
            L.on(); L.setTool('pen');
            const pixels = document.getElementById('pinkie-laser-canvas').width;
            const emit = (type,x,y) => window.dispatchEvent(new PointerEvent(type,{clientX:x,clientY:y,button:0,bubbles:true}));
            emit('pointerdown', 10, 10);
            for (let i=0;i<3700;i++) emit('pointermove', 10+(i%600)*2, 10+Math.floor(i/600)*3);
            emit('pointerup', 0, 0);
            const strokePoints = L.strokePoints().at(-1);
            L.clear(); L.off();
            return {loads,history,level:T.level,auto:T.auto,overrides:T.overrides,pixels,viewport:innerWidth,dpr:devicePixelRatio,
              strokePoints,legacyTag:!!document.querySelector('script[src*="laolao-tuning.js"]'),
              legacyLaserTag:!!document.querySelector('script[src*="laolao-laser-pointer.js"]'),
              nativeLaser:!!window.__pinkieLaserNative,legacyStageTag:!!document.querySelector('script[src*="laolao-cle-stage.js"]'),nativeStage:typeof window.Pinkie?.cleStage?.controller?.scan==='function'};
          });
          assert.ok(delayed>0,'the compiled entry must actually be delayed');
          assert.equal(data.legacyTag,false);
          assert.equal(data.legacyLaserTag,false,'retired laser reader must not be present');
          assert.equal(data.nativeLaser,true,'the native laser owns the first canvas and stroke');
          assert.equal(data.legacyStageTag,false,'the native CLE stage no longer reads a legacy module');
          assert.equal(data.nativeStage,true,'the actual native CLE stage is present for saved tuning');
          assert.match(data.loads[0]?.asset,/^index-/,'native entry boot preceded retained reader scripts');
          assert.deepEqual(data.loads.slice(1).map(x=>x.asset).sort(),
            ['buddy-rig','companion','process-card','resume'].map(name=>`laolao-${name}.js`));
          for(const {asset,native,level,ink} of data.loads) {
            assert.deepEqual([native,level,ink],[true,'saver',3],asset);
          }
          assert.deepEqual(data.history[0],[128,120000],'first history request observes the preset and manual page override');
          assert.deepEqual([data.level,data.auto,data.overrides],['saver',true,{'history.pageSize':128,'ink.scale':3}]);
          assert.equal(data.dpr,2);
          assert.equal(data.viewport,width);
          assert.equal(data.pixels,data.viewport,'the first canvas uses the saved low resolution, not the device DPR');
          assert.equal(data.strokePoints,3600,'the first committed stroke honors the saved scale');
          assert.deepEqual(pageErrors,[]);
          assert.deepEqual(failedRequests,[]);
        } finally {await context.close();}
      });
    }
  } finally {
    await server?.close();
    ui.cleanup();
  }
});
