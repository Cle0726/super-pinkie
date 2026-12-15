const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../ui/injections/laolao-workbench.js'), 'utf8');
const section = (a, b) => source.slice(source.indexOf('  function ' + a + '('), source.indexOf('  function ' + b + '('));
const lifecycle = section('disposeTab', 'closeAllTabs') +
  source.slice(source.indexOf('  async function openDiffTab('), source.indexOf('  async function refreshGit('));

function fixture(active, owned) {
  const events = [];
  const tab = {kind: 'diff', path: 'diff:a', original: {dispose: () => events.push('original')},
    modified: {dispose: () => events.push('modified')}, modifiedOwned: owned};
  const state = {tabs: [tab], active: active ? tab.path : 'diff:b'};
  const ctx = {state, editor: null, findTab: id => state.tabs.find(t => t.path === id),
    diffEditor: {getModel: () => ({original: active ? tab.original : {}}),
      setModel(value) { assert.equal(value, null); events.push('detach'); }},
    activate: id => events.push(id), renderTabs() {}, persistTabs() {}};
  vm.runInNewContext(lifecycle, ctx);
  return {ctx, events, tab};
}

for (const owned of [true, false]) {
  test('reopening a diff detaches Monaco before releasing ' + (owned ? 'owned' : 'shared') + ' models', async () => {
    const {ctx, events, tab} = fixture(true, owned);
    await ctx.openDiffTab({id: tab.path, original: {}, modified: {}});
    assert.deepEqual(events, ['detach', 'original', ...(owned ? ['modified'] : []), tab.path]);
    assert.equal(ctx.state.tabs.length, 1);
  });
}

test('closing a background diff leaves the visible comparison attached', () => {
  const {ctx, events, tab} = fixture(false, true);
  ctx.closeTab(tab.path, true);
  assert.deepEqual(events, ['original', 'modified']);
});
