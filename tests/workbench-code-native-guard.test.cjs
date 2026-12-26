const {test} = require('node:test');
const assert = require('node:assert/strict');
const {nativeCodeOwners}=require('./helpers/native-workbench-owners.cjs');
function fixture() {
  // Only registration is exercised; no commands or terminals are run.
  const stub = new Proxy(() => {}, {get: (_, key) => key === 'then' ? undefined : stub, apply: () => stub});
  const wb = {
    state: {tabs: [], root: ''}, extraStatus: new Map(), tabActions: new Map(),
    rpc: async () => ({formatters: {}}), shellQuote:String,basename:String,dirname:String,renderTabs() {}, renderStatus() {},
  };
  return Object.assign(new EventTarget(), {monaco: stub, __pinkieWorkbench: wb});
}

test('workbench code defers to an accepting core and never installs duplicate providers', async () => {
  const window = fixture();
  let calls = 0;
  window.__pinkieStartWorkbenchCode = async () => {
    calls++;
    window.__pinkieWorkbenchCode = true;
    return true;
  };
  const api=await nativeCodeOwners(window,new EventTarget());
  assert.equal(await api.start(),true);assert.equal(await api.start(),true);
  assert.equal(calls, 1);
  assert.equal(window.__pinkieWorkbench.extraStatus.size, 0);
  assert.equal(window.__pinkieWorkbench.tabActions.size, 0);
});

test('a missing, declining or failed native loader falls back to the original editor', async () => {
  for (const start of [undefined, () => false, async () => { throw new Error('chunk unavailable'); }]) {
    const window = fixture();
    window.__pinkieStartWorkbenchCode = start;
    const api=await nativeCodeOwners(window,new EventTarget());assert.equal(await api.start(),true);assert.equal(await api.start(),true);
    assert.equal(window.__pinkieWorkbenchCode, true);
    assert.deepEqual([...window.__pinkieWorkbench.extraStatus.keys()], ['lsp', 'ai']);
    assert.ok(window.__pinkieWorkbench.tabActions.has('run'));
  }
});

test('a late failure never takes ownership of a replacement workbench', async () => {
  const window = fixture();
  window.__pinkieStartWorkbenchCode = async () => {
    window.__pinkieWorkbench = fixture().__pinkieWorkbench;
    return false;
  };
  const api=await nativeCodeOwners(window,new EventTarget());assert.equal(await api.start(),false);
  assert.equal(window.__pinkieWorkbenchCode, undefined);
  assert.equal(window.__pinkieWorkbench.tabActions.size, 0);
});
