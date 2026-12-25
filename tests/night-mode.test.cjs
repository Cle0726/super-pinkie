const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const vm = require('node:vm');
const { execFileSync } = require('node:child_process');

const root = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

test('night layer is keyed on one attribute and outranks class-only theme rules', () => {
  const css = read('ui/injections/laolao-night.css');
  const selectors = css.replace(/\/\*[\s\S]*?\*\//g, '').match(/^[^{}@\s][^{}]*(?=\{)/gm) || [];
  assert.ok(selectors.length > 50);
  const topLevel = (selector) => {
    const parts = []; let depth = 0, start = 0;
    for (let i = 0; i < selector.length; i += 1) {
      const c = selector[i];
      if (c === '(' || c === '[') depth += 1;
      else if (c === ')' || c === ']') depth -= 1;
      else if (c === ',' && depth === 0) { parts.push(selector.slice(start, i)); start = i + 1; }
    }
    parts.push(selector.slice(start));
    return parts;
  };
  for (const selector of selectors) {
    for (const part of topLevel(selector)) {
      assert.match(part.trim(), /^html\[data-pinkie-night\](\[[^\]]+\])*:not\(#_n\)/, part.trim());
    }
  }
});

test('night switch follows the native color mode and tells the native shell', () => {
  const js = read('ui/injections/laolao-night.js');
  assert.match(js, /data-theme-mode/);
  assert.match(js, /prefers-color-scheme: dark/);
  assert.match(js, /laolaoWindowControl/);
  assert.match(js, /disconnect\(\)/);
  const swift = ['Launcher.swift', 'LauncherBrowser.swift', 'LauncherWebBridge.swift']
    .map((f) => read(`desktop/macos/pinkie/Sources/${f}`))
    .join('\n');
  assert.match(swift, /"appearance"/);
  assert.match(swift, /func applyNightAppearance\(\)/);
});

test('night switch runs before anything paints and the night stylesheet loads last', async()=>{
  const head = require('./fixtures/shared-ui.cjs').sharedUi({'entries': ['laolao-night.js'], 'assets': []});
  await (await import('./helpers/native-skin-style.mjs')).assertNativeSkinRegistration('laolao-night.css');
  const nightAt = head.indexOf('laolao-night.js');
  assert.ok(nightAt < head.indexOf('<link'), 'night runs before any stylesheet');
  assert.ok(!head.includes('laolao-night.css') && !head.includes('laolao-theme.css'));
});

test('installing over an old fragment moves night assets, uses root paths and stays idempotent', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pinkie-night-'));
  const file = path.join(dir, 'index.html');
  try {
    const template = fs.readFileSync(path.join(root, 'ui/control-ui.index.html'), 'utf8');
    for (const match of template.matchAll(/(?:src|href)=["']\.?\/(assets\/[^?"']+)/g)) {
      const asset = path.join(dir, match[1]);
      fs.mkdirSync(path.dirname(asset), {recursive: true});
      fs.writeFileSync(asset, 'upstream fixture');
    }
    for (const prefix of ['./', '/']) {
      fs.writeFileSync(file, `<html><head data-boot="1"><script type="module" src="${prefix}assets/index-fixture.js?pinkie-surface=6"></script><script defer src="${prefix}laolao-night.js?v=old"></script><link rel="stylesheet" href="${prefix}laolao-night.css?v=old"></head><body><openclaw-app></openclaw-app></body></html>`);
      const run = () => execFileSync('python3', [path.join(root, 'tools/ui-parity/bundle.py'), 'install', '--root', root, '--control-ui', dir]);
      run(); const output = fs.readFileSync(file, 'utf8');
      assert.match(output, /<head\b[^>]*>\s*<script src="\/laolao-night\.js\?v=[^" ]+"><\/script>/i);
      assert.equal((output.match(/laolao-night\.js/g) || []).length, 1);
      assert.equal((output.match(/laolao-night\.css/g) || []).length, 0, 'old linked skin is removed on upgrade');
      assert.ok(!output.includes('"./assets/'));
      run(); assert.equal(fs.readFileSync(file, 'utf8'), output);
    }
  } finally { fs.rmSync(dir, {recursive:true, force:true}); }
});

function nightHarness({saved = 'system', mediaDark = false, native = null, unrelated = null} = {}) {
  const attrs = new Map(native ? [['data-theme-mode', native]] : []);
  const settings = new Map();
  if (unrelated) settings.set('openclaw.control.settings.v1:ws://elsewhere:9999', JSON.stringify({themeMode:unrelated}));
  const key = 'openclaw.control.settings.v1:ws://127.0.0.1:18789';
  settings.set(key, JSON.stringify({themeMode:saved}));
  const listeners = new Map(), messages = [];
  let mediaChange, mutation, observed = false;
  const media = {matches:mediaDark, addEventListener:(_name, fn)=>{mediaChange=fn;}};
  const window = {matchMedia:()=>media,
    webkit:{messageHandlers:{laolaoWindowControl:{postMessage:m=>messages.push(m)}}},
    addEventListener:(name, fn)=>listeners.set(name, fn), dispatchEvent:()=>{}};
  const context = {window, location:{protocol:'http:',host:'127.0.0.1:18789',hostname:'127.0.0.1'},
    matchMedia:()=>media, setTimeout:fn=>fn(),
    localStorage:{getItem:key=>settings.get(key) ?? null},
    document:{documentElement:{getAttribute:name=>attrs.get(name) ?? null,
      toggleAttribute:(name, on)=>{if(on) attrs.set(name, ''); else attrs.delete(name);}}},
    CustomEvent:class {constructor(name, options){this.type=name;this.detail=options.detail;}},
    MutationObserver:class {constructor(fn){mutation=fn;} observe(){observed=true;} disconnect(){observed=false;}},
  };
  vm.runInNewContext(read('ui/injections/laolao-night.js'), context);
  return {attrs, media, messages, listeners, window, get observed(){return observed;},
    changeMedia(on){media.matches=on;mediaChange();},
    changeNative(mode){attrs.set('data-theme-mode',mode); if(observed) mutation();},
    setSaved(mode){settings.set(key, JSON.stringify({themeMode:mode}));window.__pinkieNight.apply();}};
}

test('cold start uses the selected gateway setting rather than an unrelated saved theme', () => {
  const h = nightHarness({saved:'dark', unrelated:'light'});
  assert.equal(h.window.__pinkieNight.on, true);
  assert.equal(h.messages.at(-1).mode, 'dark');
  h.changeNative('light');
  assert.equal(h.window.__pinkieNight.on, false);
});

test('system appearance changes and returning from page cache keep the night layer in sync', () => {
  const h = nightHarness();
  h.changeMedia(true);
  assert.equal(h.window.__pinkieNight.on, true);
  h.listeners.get('pagehide')();
  assert.equal(h.observed, false);
  h.listeners.get('pageshow')();
  assert.equal(h.observed, true);
  h.changeNative('light');
  assert.equal(h.window.__pinkieNight.on, false);
});

test('switching dark to system still updates native preference when both resolve to dark', () => {
  const h = nightHarness({saved:'dark',mediaDark:true,native:'dark'});
  h.setSaved('system');
  assert.equal(h.window.__pinkieNight.on, true);
  assert.equal(h.messages.at(-1).mode, 'system');
  const swift = ['Launcher.swift', 'LauncherBrowser.swift', 'LauncherWebBridge.swift']
    .map((f) => read(`desktop/macos/pinkie/Sources/${f}`))
    .join('\n');
  assert.match(swift, /NSApp\.appearance = followSystem \? nil : appearance/);
  assert.match(swift, /message\.webView === webView,\s*let body[^]*?body\["action"\] as\? String == "appearance"/);
});

test('companion, redesign, immersion and the 25 companion poses ship on both platforms', async()=>{
  const head = require('./fixtures/shared-ui.cjs').sharedUi({'entries': ['laolao-companion.css', 'laolao-companion.js', 'laolao-night.js'], 'assets': []});
  assert.doesNotMatch(head,/laolao-immersion\.js/);
  assert.equal(fs.existsSync(path.join(root,'ui/injections/laolao-immersion.js')),false);
  // The retained companion reads recent pointer coordinates and energy,
  // and requests sparkle marks from the compatible immersion owner.
  const companion=read('ui/injections/laolao-companion.js');
  assert.match(companion,/__pinkieImmersion\?\.floatMark/);
  assert.match(companion,/imm\?\.pointer && now - imm\.pointer\.t < 1500/);
  await (await import('./helpers/native-immersion-fixture.mjs')).withNativeImmersion(async page=>{
    assert.deepEqual(await page.evaluate(()=>['sheen','floatMark','flyAway','fixBold'].map(key=>typeof window.__pinkieImmersion[key])),['function','function','function','function']);
    const bridge=await page.evaluate(async()=>{
      const card=document.querySelector('.card.chat');
      card.style.cssText='width:500px;height:300px';
      const r=card.getBoundingClientRect();
      card.dispatchEvent(new PointerEvent('pointermove',{bubbles:true,clientX:r.left+50,clientY:r.top+40,pointerType:'mouse'}));
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
      const p=window.__pinkieImmersion.pointer;
      window.__pinkieImmersion.floatMark(r.left+50,r.top+40,'sparkle');
      return {coords:[p?.x,p?.y],recent:Number.isFinite(p?.t)&&performance.now()-p.t<1500,sparkles:document.querySelectorAll('.r3-mark--sparkle').length};
    });
    assert.deepEqual(bridge,{coords:[50,40],recent:true,sparkles:1});
    await page.waitForFunction(()=>!document.querySelector('.r3-mark--sparkle'));
  });
  await (await import('./helpers/native-skin-style.mjs')).assertNativeSkinRegistration('laolao-night.css','laolao-redesign.css');
  for (const mode of ['chat','project','thinking','learning','unrestricted'])
    for (const state of ['rest','typing','working','happy','sleepy'])
      require('./fixtures/shared-ui.cjs').sharedUi({assets:[`laolao-pinkie-buddy-${mode}-${state}.png`]});
});

test('Pinkie steps aside while a composer popover is open, and typing adds no effects', {timeout:60000}, async () => {
  const css = read('ui/injections/laolao-companion.css');
  assert.match(css, /\.agent-chat__composer-shell:has\(details\[open\], \.chat-settings-popover--open\) > \.pinkie-buddy/);
  const {withNativeImmersion,nativeImmersionCode}=await import('./helpers/native-immersion-fixture.mjs');
  assert.doesNotMatch(await nativeImmersionCode(),/r3-mote|r3-tap|r3-light/);
  await withNativeImmersion(async page=>{
    const data=await page.evaluate(()=>{
      const ta=document.querySelector('textarea');
      ta.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',data:'字'}));
      return {energy:window.__pinkieImmersion.energy,extras:document.querySelectorAll('.r3-mote,.r3-tap,.r3-light,.r3-ghost,.r3-mark').length};
    });
    assert.ok(data.energy>0&&data.energy<=1,'typing still feeds only ambient energy');
    assert.equal(data.extras,0,'no typing effects are mounted');
  });
});
