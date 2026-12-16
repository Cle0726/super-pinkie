const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {test} = require('node:test');

const source = fs.readFileSync(path.join(__dirname, '../ui/injections/laolao-session-cards.js'), 'utf8');

function boot(readyState, starter) {
  const window = new EventTarget();
  const document = Object.assign(new EventTarget(), {readyState});
  const counts = {observers: 0, frames: 0};
  window.Pinkie = {domWatch: {createObserver: () => ({watch() { counts.observers++; }})}};
  if (starter) window.__pinkieStartSessionCards = starter;
  vm.runInNewContext(source, {
    window, document, MutationObserver: class {},
    requestAnimationFrame() { return ++counts.frames; },
  });
  assert.equal(typeof window.PinkieSessionCards.forkEntryId, 'function');
  return {window, document, counts};
}

test('native first starts one owner without legacy observers or frames', () => {
  let starts = 0;
  const {counts, window} = boot('interactive', () => { starts++; return true; });
  window.dispatchEvent(new Event('resize'));
  assert.equal(starts, 1);
  assert.deepEqual(counts, {observers: 0, frames: 0});
});

test('deferred legacy first waits for the module boot and hands off only once', () => {
  const {counts, document, window} = boot('interactive');
  let starts = 0;
  window.__pinkieStartSessionCards = () => { starts++; return true; };
  document.dispatchEvent(new Event('DOMContentLoaded'));
  window.dispatchEvent(new Event('load'));
  assert.equal(starts, 1);
  assert.deepEqual(counts, {observers: 0, frames: 0});
});

test('old core and declined handoff both retain legacy rendering', () => {
  for (const starter of [undefined, () => false]) {
    const {counts, document, window} = boot('interactive', starter);
    document.dispatchEvent(new Event('DOMContentLoaded'));
    window.dispatchEvent(new Event('load'));
    assert.deepEqual(counts, {observers: 1, frames: 1});
  }
  assert.deepEqual(boot('complete').counts, {observers: 1, frames: 1});
});
