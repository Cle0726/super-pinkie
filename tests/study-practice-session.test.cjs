const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const code = fs.readFileSync(path.join(__dirname, '../ui/injections/laolao-game-practice-session.js'), 'utf8');

function setup(call) {
  const store = new Map();
  const window = Object.assign(new EventTarget(), {__pinkieGame:{call}});
  const document = Object.assign(new EventTarget(), {createElement: () => ({remove(){}})});
  const localStorage = {
    getItem:key => store.get(key) ?? null,
    setItem:(key, value) => store.set(key, value),
    removeItem:key => store.delete(key),
  };
  vm.runInNewContext(code, {window, document, localStorage, setTimeout, clearTimeout});
  return {api:window.Pinkie.practiceSession, pending:id => JSON.parse(localStorage.getItem('pinkie-practice-pending:' + id))};
}

test('a delayed acknowledgement after remount cannot erase newer unsynced input; choice index zero and explicit clears survive', async () => {
  const pendingSave = Promise.withResolvers();
  const calls = [];
  const {api,pending} = setup((method, fields) => {
    assert.equal(method, 'practice.saveDraft');
    calls.push(fields);
    return calls.length === 1 ? pendingSave.promise : {ok:false};
  });
  const first = api.session({setId:'one'}, {});
  first.write({itemId:'A'}, 0);
  first.write({itemId:'B'}, 'old');
  const request = first.flush();
  first.stop();
  await Promise.resolve();
  const second = api.session({setId:'one',updatedAt:1}, {});
  assert.equal(second.drafts.A, 0);
  second.write({itemId:'B'}, 'new input');
  pendingSave.resolve({ok:true});
  await request;
  assert.deepEqual(pending('one').drafts, {A:0, B:'new input'});
  second.write({itemId:'B'}, '');
  await second.flush();
  assert.deepEqual(pending('one').drafts, {A:0});
  assert.equal(calls.length,2);
  assert.equal(calls[1].replace,true);
  second.stop(true);
  assert.equal(pending('one'),null);
});

test('the restored view owns keydown, pause and cleanup; unmount before resolution prevents attachment', async () => {
  const requests = [];
  const {api} = setup(method => {
    assert.equal(method,'practice.current');
    const request = Promise.withResolvers();
    requests.push(request);
    return request.promise;
  });
  const host = {isConnected:true,replaceChildren(){}};
  const state = {}, events = [];
  const mount = () => {
    events.push('mounted');
    return {
      keydown:e => events.push(e.key),
      pause:() => events.push('paused'),
      unmount:() => events.push('destroyed'),
    };
  };
  const late = api.resume(host, state, mount);
  late.unmount();
  requests[0].resolve({setId:'late', items:[{}]});
  await new Promise(setImmediate);
  assert.deepEqual(events,[]);
  const live = api.resume(host, state, mount);
  requests[1].resolve({setId:'live', items:[{}]});
  await new Promise(setImmediate);
  live.keydown({key:'Enter'});
  live.pause();
  live.unmount();
  assert.equal(state.practiceSet.setId, 'live');
  assert.deepEqual(events, ['mounted','Enter','paused','destroyed']);
});
