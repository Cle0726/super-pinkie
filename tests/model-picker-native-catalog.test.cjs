const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (rel) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');

// Every session and provider response below is an in-memory test fixture.
function nativeCatalog() {
  const source = read('ui/injections/laolao-model-picker.js')
    .replace(/\}\)\(\);\s*$/, 'window.__pickerTest = {ensureFallbackData, watchPicker};})();');
  const requests = [];
  const window = {
    Pinkie: {modelPickerSurface: Object.freeze({version: 1})},
    addEventListener() {}, removeEventListener() {},
    __laolaoSidebar: {gwRequest(method) {
      return new Promise((resolve, reject) => requests.push({method, resolve, reject}));
    }},
  };
  const session = {sessionKey: 'agent:fixture-one:synthetic:initial'};
  const details = {dataset: {}, isConnected: true, open: true, closest: () => ({dataset: session})};
  const browser = {querySelectorAll: () => [], querySelector: () => null};
  details.matches = selector => selector.includes('details.chat-controls__model');
  details.querySelector = selector => selector === '.chat-controls__model-browser' ? browser : null;
  let toggle;
  const document = {
    addEventListener(name, fn) { if (name === 'toggle') toggle = fn; },
    createElement() { assert.fail('native rows belong to the host'); },
  };
  vm.runInNewContext(source, {window, document, requestAnimationFrame() {}});
  const load = () => window.__pickerTest.ensureFallbackData(details, browser);
  const watch = () => { details.open = false; window.__pickerTest.watchPicker(details); };
  const open = () => { details.open = true; toggle({target: details}); };
  return {requests, session, details, load, watch, open, ready: () => details.dataset.pinkieFallbackReady};
}

for (const outcome of ['loaded', 'empty', 'rejected']) {
  test(`native picker publishes a settled ${outcome} catalog without another session event`, async () => {
    const h = nativeCatalog();
    const state = h.load();
    const [catalog, sessions] = h.requests;
    assert.equal(h.ready(), '0');
    if (outcome === 'rejected') {
      sessions.resolve({sessions: []});
      catalog.reject(new Error('offline'));
    } else {
      catalog.resolve({models: outcome === 'loaded' ? [{id: 'm', provider: 'p'}] : []});
      await new Promise(setImmediate);
      assert.equal(h.ready(), '0', 'metadata alone is not a settled session snapshot');
      sessions.resolve({sessions: []});
    }
    await new Promise(setImmediate);
    assert.equal(h.ready(), '1');
    assert.equal(state.loading, false);
    assert.equal(Boolean(state.error), outcome !== 'loaded');
    assert.equal(h.details.dataset.pinkieFallback, undefined);
    h.load();
    assert.deepEqual(h.requests.map(r => r.method), ['chat.metadata', 'sessions.list']);
  });
}

test('native picker ignores a stale catalog even before the next session scan', async () => {
  const h = nativeCatalog();
  h.load();
  h.session.sessionKey = 'agent:fixture-two:synthetic:previous';
  h.requests[0].resolve({models: [{id: 'late', provider: 'p'}]});
  h.requests[1].resolve({sessions: []});
  await new Promise(setImmediate);
  assert.equal(h.ready(), '0');
  h.load();
  h.session.sessionKey = 'agent:fixture-three:synthetic:current';
  const current = h.load();
  h.requests[2].reject(new Error('stale'));
  h.requests[3].resolve({sessions: []});
  await new Promise(setImmediate);
  assert.equal(h.ready(), '0');
  assert.equal(current.error, undefined);
  h.requests[4].resolve({models: [{id: 'now', provider: 'p'}]});
  h.requests[5].resolve({sessions: []});
  await new Promise(setImmediate);
  assert.equal(h.ready(), '1');
  assert.equal(current.models[0].id, 'now');
});

for (const sameAgent of [true, false]) {
  test(`opening a reused native picker binds the new session without a selection event (same agent: ${sameAgent})`, async () => {
    const h = nativeCatalog();
    h.watch();
    h.session.sessionKey = sameAgent ? 'agent:fixture-one:synthetic:reopened' : 'agent:fixture-two:synthetic:cross-agent';
    h.open();
    h.open();
    const methods = ['chat.metadata', 'sessions.list'];
    if (!sameAgent) methods.push('chat.metadata');
    methods.push('sessions.list');
    assert.deepEqual(h.requests.map(r => r.method), methods);
    const models = [{id: 'm', provider: 'p'}];
    if (sameAgent) h.requests[0].resolve({models});
    else h.requests[0].reject(new Error('stale catalog'));
    h.requests[1].resolve({sessions: []});
    await new Promise(setImmediate);
    assert.equal(h.ready(), '0', 'the old session cannot mark the new picker ready');
    if (!sameAgent) h.requests[2].resolve({models});
    h.requests.at(-1).resolve({sessions: [{key: h.session.sessionKey, model: 'm', modelProvider: 'p'}]});
    await new Promise(setImmediate);
    assert.equal(h.ready(), '1');
    assert.equal(h.load().session.key, h.session.sessionKey);
    assert.equal(h.details.dataset.pinkieFallback, undefined);
    assert.deepEqual(h.requests.map(r => r.method), methods);
  });
}
