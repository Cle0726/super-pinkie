const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../ui/injections/laolao-workbench-code.js'), 'utf8');
function run(window) {
  return vm.runInNewContext(source, {
    window, document: new EventTarget(), setInterval: () => 1, clearInterval() {},
    navigator: {platform: 'Linux'}, CustomEvent,
  });
}
function fixture() {
  // Only registration is exercised; no commands or terminals are run.
  const stub = new Proxy(() => {}, {get: (_, key) => key === 'then' ? undefined : stub, apply: () => stub});
  const wb = {
    state: {tabs: [], root: ''}, extraStatus: new Map(), tabActions: new Map(),
    rpc: async () => ({formatters: {}}), renderTabs() {}, renderStatus() {},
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
  await run(window);
  await run(window);
  assert.equal(calls, 1);
  assert.equal(window.__pinkieWorkbench.extraStatus.size, 0);
  assert.equal(window.__pinkieWorkbench.tabActions.size, 0);
});

test('a missing, declining or failed native loader falls back to the original editor', async () => {
  for (const start of [undefined, () => false, async () => { throw new Error('chunk unavailable'); }]) {
    const window = fixture();
    window.__pinkieStartWorkbenchCode = start;
    await run(window);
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
  await run(window);
  assert.equal(window.__pinkieWorkbenchCode, undefined);
  assert.equal(window.__pinkieWorkbench.tabActions.size, 0);
});
