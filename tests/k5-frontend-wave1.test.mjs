import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {controlStyles} from '../tools/study-desk/control-assets.mjs';
import {settingsRule, settingsRoot} from './helpers/settings-native-css.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('sidebar drawer solid base and auto-hide breakpoints align with 1100px drawer threshold', () => {
  const css = read('ui/injections/laolao-sidebar-surface.css');
  assert.match(css, /@media \(min-width:\s*1101px\)/);
  assert.doesNotMatch(css, /@media \(min-width:\s*851px\)/);
  assert.match(css, /@media \(max-width:\s*1100px\)\s*\{[^}]*--sb-base:\s*var\(--pk-solid\)/);
  assert.match(css, /-webkit-backdrop-filter:\s*none;\s*backdrop-filter:\s*none !important;/);
});

test('user settings model picker wraps brand row and highlights selected model', async () => {
  const js = read('ui/injections/laolao-settings-user.js');
  const rule = await settingsRule(`${settingsRoot} .pinkie-user-settings__brand-row`, 'flex-wrap');
  assert.equal(rule.decl['flex-wrap'], 'wrap');
  assert.equal(rule.decl.overflow, 'visible');
  await settingsRule(`${settingsRoot} .pinkie-user-settings__model-choice.is-selected`);
  assert.match(js, /classList\.toggle\("is-selected",\s*on\)/);
  assert.match(js, /setAttribute\("aria-selected",\s*String\(on\)\)/);
});

test('mode transition fx guards webgl context loss and hidden-window covered deadlock', {timeout:120_000}, async t => {
  const {nativeFxPage,transitionGuard}=await import('./helpers/native-mode-transition.mjs');
  const page=await nativeFxPage(t);
  for(const kind of ['contextloss','hidden','coverage-timeout']){
    assert.deepEqual(await transitionGuard(page,kind),{result:'rejected',removed:true,count:0,listenerBefore:1,listenerAfter:0,coverCancelled:true},kind+' releases the switcher fallback and resident overlay');
  }
});

test('side-by-side status polling latches unsupported on unknown method', () => {
  const js = read('ui/injections/laolao-side-by-side.js');
  assert.match(js, /let statusUnsupported = false;/);
  assert.match(js, /if \(statusUnsupported\) return;/);
  assert.match(js, /unknown method\/i\.test\(/);
});

test('all four additional provider SVGs exist and are wired in model-picker.css', () => {
  const css = read('ui/injections/laolao-model-picker.css');
  for (const brand of ['mimo', 'stepfun', 'antigravity', 'workbuddy']) {
    const svgPath = path.join(ROOT, 'ui/assets', `laolao-provider-${brand}.svg`);
    assert.ok(fs.existsSync(svgPath), `missing ${svgPath}`);
    const svg = fs.readFileSync(svgPath, 'utf8');
    assert.match(svg, /^<svg\b[^>]*viewBox="0 0 24 24"/);
    assert.ok(css.includes(`/laolao-provider-${brand}.svg`), `missing CSS rule for ${brand}`);
  }
});

test('motion and splash wrap wallpaper and splash assets via __pinkieAsset', () => {
  const motion = read('ui/injections/laolao-motion.js');
  const splash = read('ui/injections/laolao-splash.js');
  assert.match(motion, /__pinkieAsset[^;\n]*laolao-wallpaper\.png/);
  assert.match(splash, /__pinkieAsset[^;\n]*laolao-splash\.png/);
});

test('WebKit backdrop-filter prefixes and vh fallbacks before dvh are present', async () => {
  for (const rel of [
    'ui/injections/laolao-companion.css',
  ]) {
    const css = read(rel);
    assert.match(css, /-webkit-backdrop-filter:/, `missing -webkit-backdrop-filter in ${rel}`);
  }
  // Notes/vocabulary styles are native now. Keep the same prefix guarantee
  // on their exact dialog backdrops in the real packaged UI.
  const native = await controlStyles('.pinkie-desk-notes .n-dialog::backdrop', '.v-dialog::backdrop', '#pinkie-update-v2');
  assert.match(native, /\.laolao-learning-[^{},]+\{[^}]*-webkit-backdrop-filter:\s*blur\(18px\)/);
  assert.match(native, /#pinkie-update-v2\{[^}]*-webkit-backdrop-filter:/);
  assert.match(native, /#pinkie-study-desk \.pinkie-desk-notes \.n-dialog::backdrop\{[^}]*-webkit-backdrop-filter:\s*blur\(8px\)/);
  assert.match(native, /#pinkie-study-desk \.v-dialog::backdrop\{[^}]*-webkit-backdrop-filter:\s*blur\(8px\)/);
  assert.match(native, /\.laolao-ask\{[^}]*max-height:calc\(100vh - 24px\);max-height:calc\(100dvh - 24px\)/);
  // Practice is now supplied by the actual selected Core package. Preserve the vh-before-dvh fallback.
  const practice = await controlStyles('.pinkie-practice-dialog');
  assert.match(practice, /\.pinkie-practice-dialog\{[^}]*max-height:calc\(100vh[^;]*;max-height:calc\(100dvh[^;}]*/);
  const memory = await controlStyles('.laolao-memory-panel');
  assert.match(memory, /\.laolao-memory-panel[^{}]*\{[^}]*100vh|\.laolao-memory-editor[^{}]*\{[^}]*42vh/);
  for (const rel of [
    'ui/injections/laolao-model-picker.css',
  ]) {
    const css = read(rel);
    assert.match(css, /100vh|42vh/, `missing vh fallback in ${rel}`);
  }
});
