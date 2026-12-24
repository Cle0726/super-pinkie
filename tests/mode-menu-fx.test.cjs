const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = (name) => fs.readFileSync(path.join(root, name), 'utf8');
const native=async()=>(await import('./helpers/native-mode-menu-style.mjs')).nativeModeMenuStyle();
const pick=(rules,selector,prop,value)=>rules.some(r=>r.selector.includes(selector)&&String(r.decl[prop]??'').includes(value));
const frame=(frames,name,prop,value)=>frames.some(f=>f.name===name&&f.decls.some(d=>d[prop]===value));
const switcher = read('ui/injections/laolao-mode-switcher.js');

test('every mode owns its palette, halo, and one signature motion', async () => {
  const {rules,frames}=await native();
  const palettes = {
    chat: {colors: ['#e94f91', '#f6bd69'], motions: ['chat-bounce', 'chat-balloon']},
    project: {colors: ['#e75d9c', '#59aaa5'], motions: ['project-peek', 'project-paper']},
    thinking: {colors: ['#9d74c8', '#8bc6df'], motions: ['thinking-tilt', 'thinking-bubbles', 'thinking-star']},
    learning: {colors: ['#b277c7', '#f4c66d'], motions: ['learning-star-draw', 'learning-pen']},
    unrestricted: {colors: ['#ef568f', '#f3ca63', '#63bfe9'], motions: ['unrestricted-steps', 'unrestricted-speed']},
  };
  for(const [mode,{colors,motions}] of Object.entries(palettes)){
    const palette=rules.find(r=>r.selector.includes('.laolao-mode-button__portrait[data-mode="'+mode+'"]')&&r.decl['--laolao-mode-fx-a']);
    assert.ok(palette,mode);
    for(const color of colors)assert.ok(Object.values(palette.decl).includes(color),mode+' '+color);
    for(const name of motions)assert.ok(frames.some(f=>f.name==='laolao-mode-fx-'+name),mode+' '+name);
  }
  assert.ok(rules.some(r=>Object.values(r.decl).some(v=>v.includes('conic-gradient(from 28deg'))));
  assert.ok(rules.some(r=>r.selector.includes('.laolao-mode-button__portrait.is-current .laolao-mode-button__halo')));
});

test('thinking mode gives its three bubbles independent, staggered entrances before the star', async () => {
  const {rules,frames}=await native();
  assert.match(switcher, /mode\.id === "thinking"[\s\S]*?index < 3[\s\S]*?document\.createElement\("i"\)/);
  for(const [index,delay] of [[1,0],[2,80],[3,160]]){const r=rules.find(r=>r.selector.includes('.laolao-mode-button__fx-bubbles > i:nth-child('+index+')'));assert.ok(r);const value=r.decl['--laolao-mode-fx-bubble-delay'];assert.equal(parseFloat(value)*(value.endsWith('ms')?1:1000),delay);}
  assert.ok(rules.some(r=>r.selector.includes('fx-bubbles > i')&&r.decl.animation.includes('laolao-mode-fx-thinking-bubbles')&&r.decl.animation.includes('var(--laolao-mode-fx-bubble-delay)')));
  const star=rules.find(r=>r.decl.animation.startsWith('laolao-mode-fx-thinking-star '));assert.ok(star);
  const times=[...star.decl.animation.matchAll(/(?:^|\s)(\d+(?:\.\d+)?|\.\d+)(ms|s)(?=\s|$)/g)].map(([,value,unit])=>Number(value)*(unit==='s'?1000:1));
  assert.deepEqual(times,[280]);

});

test('menu enters in staggered portrait pops and the current check pops once', async () => {
  const {rules,frames}=await native();
  assert.match(switcher, /--laolao-mode-fx-delay", `\$\{index \* 40\}ms`/);
  assert.ok(pick(rules,'laolao-mode-menu--fx-opening','animation','laolao-mode-fx-option-in'));
  assert.ok(frame(frames,'laolao-mode-fx-portrait-in','scale','0.6'));
  assert.ok(pick(rules,'.laolao-mode-menu__option[aria-checked="true"]','animation','laolao-mode-fx-check-in'));
  assert.match(switcher, /laolao-mode-menu--fx-opening/);
});

test('the only repeating effect is the open menu current-mode halo', async () => {
  const {rules}=await native();
  const repeats=rules.filter(r=>/\.laolao-mode-(?:menu|button|fx-burst)/.test(r.selector)&&r.decl.animation.includes('infinite'));
  assert.equal(repeats.length,1,'no ambient animation should keep running');
  assert.match(repeats[0].decl.animation,/laolao-mode-fx-halo-breathe/);
  assert.match(repeats[0].selector,/laolao-mode-menu--fx .*aria-checked="true".*laolao-mode-button__halo/s);
});

test('selection burst starts before menu removal and does not postpone the transition', async () => {
  const {rules,frames}=await native();
  const switchStart = switcher.indexOf('const switchMode = async');
  const selection = switcher.indexOf('launchSelectionBurst(sourceOption, mode);', switchStart);
  const close = switcher.indexOf('closeMenu();', selection);
  const transition = switcher.indexOf('playModeTransition(mode)', close);
  assert.ok(selection > switchStart && close > selection && transition > close);
  assert.match(switcher, /for \(let index = 0; index < 5; index \+= 1\).*document\.createElement\("i"\)/s);
  assert.ok(frame(frames,'laolao-mode-fx-selection-avatar','scale','1.15'));
  assert.ok(pick(rules,'laolao-mode-fx-burst','z-index','2147483647'));
});

test('a real mode change queues exactly one top portrait swap, while normal repaint stays quiet', async () => {
  const {rules,frames}=await native();
  assert.match(switcher, /let presentedModeId = null;/);
  assert.match(switcher, /const previousMode = presentedModeId \?\? document\.documentElement\.getAttribute\("data-laolao-mode"\);/);
  assert.match(switcher, /if \(previousMode && !modeFxReduced\(\)\) \{[\s\S]*from: previousMode,[\s\S]*to: mode\.id,[\s\S]*armed: !switching/);
  const transitionFinish = switcher.slice(
    switcher.indexOf('await finishModeTransition(targetMode, transition);'),
    switcher.indexOf('flushPendingModePortraitFx(targetMode);', switcher.indexOf('await finishModeTransition(targetMode, transition);')) + 'flushPendingModePortraitFx(targetMode);'.length,
  );
  assert.match(transitionFinish, /await finishModeTransition\(targetMode, transition\);[\s\S]*?modeTransitionTargetId = null;[\s\S]*?laolao:mode-transition-finished[\s\S]*?pinkie:session-selected[\s\S]*?render\(\);[\s\S]*?flushPendingModePortraitFx\(targetMode\);/);
  assert.match(switcher, /pending\.armed = true;\s*render\(\);/);
  assert.match(switcher, /force: shouldSwapPortrait,/);
  assert.match(switcher, /createPortraitImage\(outgoingMode\?\.avatarSmall\) \|\| currentPortrait/);
  assert.match(switcher, /laolao-mode-button__portrait--fx-swap/);
  assert.match(switcher, /const modeSignatureCleanup = new WeakMap\(\);/);
  assert.match(switcher, /modeSignatureCleanup\.get\(option\)\?\.\(\);/);
  assert.match(switcher, /event\.animationName === modeSignatureAnimation\[option\.dataset\.mode\]/);
  assert.match(switcher, /MODE_MENU_FX_ACTION_LIFETIME = 1100/);
  assert.ok(frames.some(f=>f.name==='laolao-mode-fx-top-out'));
  assert.ok(frames.some(f=>f.name==='laolao-mode-fx-top-in'));
  assert.ok(frames.some(f=>f.name==='laolao-mode-fx-top-halo-flash'));
  assert.ok(rules.some(r=>r.selector.includes('laolao-mode-switcher:hover .laolao-mode-button__portrait:not(')));
  assert.equal((switcher.match(/new MutationObserver\(/g) || []).length, 0, 'FX adds no new observer');
});

test('reduced motion removes all portrait effects but retains a static halo', async () => {
  const {rules}=await native();
  const reduced=rules.filter(r=>r.at.includes('(prefers-reduced-motion: reduce)'));
  assert.ok(pick(reduced,'.laolao-mode-button__portrait','animation','none'));
  assert.ok(pick(reduced,'.laolao-mode-button__portrait','transition','none'));
  for(const sel of ['.laolao-mode-button__fx','.laolao-mode-button__fx-bubbles'])assert.ok(pick(reduced,sel,'display','none'));
  assert.ok(!reduced.some(r=>r.selector.includes('laolao-mode-button__halo')&&r.decl.display==='none'));
  assert.ok(reduced.some(r=>r.selector.includes('.laolao-mode-button__portrait.is-current .laolao-mode-button__halo')));
});

test('FX keyframes stay on compositor-friendly independent properties', async () => {
  const {rules,frames}=await native();
  assert.ok(frames.length>0);
  for(const f of frames)for(const d of f.decls){
    assert.ok(!Object.hasOwn(d,'transform'),f.name);
    assert.ok(!Object.hasOwn(d,'filter'),f.name);
  }
  assert.ok(rules.some(r=>r.decl['stroke-dashoffset']==='96')||frames.some(f=>f.decls.some(d=>d['stroke-dashoffset']==='96')));
  assert.ok(frames.some(f=>f.name==='laolao-mode-fx-learning-star-draw'));
});

test('portraits never contain a stray "null" text node from the optional bubble layer', () => {
  // Element.append(null) inserts the string "null" and pushes the avatar down.
  assert.doesNotMatch(switcher, /portrait\.append\(halo, fx, bubbles, star, avatar\)/);
  assert.match(switcher, /portrait\.append\(\.\.\.\[halo, fx, bubbles, star, avatar\]\.filter\(Boolean\)\)/);
});
