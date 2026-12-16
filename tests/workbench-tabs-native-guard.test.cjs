const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../ui/injections/laolao-workbench.js'), 'utf8');
function section(from, to) {
  const start = source.indexOf(from);
  const end = source.indexOf(to, start);
  assert.ok(start >= 0 && end > start);
  return source.slice(start, end);
}
const unit = section('  async function openFile(', '  async function loadTab(')
  + section('  function closeTab(', '  function renderTabs(')
  + section('  async function openDiffTab(', '  async function refreshGit(');

function fixture() {
  const state = {tabs: [], active: ''};
  const events = [];
  const record = name => (...args) => events.push([name, ...args]);
  const ctx = {
    state, Pinkie: {workbench: {}}, editor: null, diffEditor: null, isMac: false,
    findTab: p => state.tabs.find(t => t.path === p), basename: p => p.split('/').pop(),
    confirmTwice: () => false, activate: record('activate'), disposeTab: record('dispose'),
    renderTabs: record('render'), renderCrumbs() {}, renderTree() {}, renderStatus() {},
    renderWelcome() {}, persistTabs: record('persist'),
  };
  vm.runInNewContext(unit, ctx);
  return {ctx, state, events};
}

test('late native tab lifecycle receives live handles and exclusively owns each operation', async () => {
  const {ctx, state, events} = fixture();
  const calls = [];
  const api = ctx.Pinkie.workbench.tabLifecycle = {};
  for (const name of ['openFile', 'openDiffTab', 'pinTab', 'closeTab', 'closeAllTabs']) {
    api[name] = (...args) => { calls.push([name, ...args]); return name === 'pinTab'; };
  }
  const options = {preview: true, line: 3}, spec = {id: 'diff:a'};
  await ctx.openFile('a', options);
  await ctx.openDiffTab(spec);
  ctx.pinTab('a');
  ctx.editor = {};
  ctx.closeTab('a', true);
  ctx.diffEditor = {};
  ctx.closeAllTabs(false);
  assert.deepEqual(calls.map(c => c[0]), Object.keys(api));
  assert.equal(calls[0][1].state, state);
  assert.equal(calls[0][3], options);
  assert.equal(calls[1][2], spec);
  assert.equal(calls[2][1], state);
  assert.equal(calls[3][1].editor, ctx.editor);
  assert.equal(calls[3][3], true);
  assert.equal(calls[4][1].diffEditor, ctx.diffEditor);
  assert.equal(calls[4][2], false);
  assert.deepEqual(events, [['render']]);
  assert.equal(state.tabs.length, 0);
});

test('an incomplete owner leaves missing operations on the legacy path', async () => {
  const {ctx, state} = fixture();
  ctx.Pinkie.workbench.tabLifecycle = {openFile: true};
  await ctx.openFile('a', {preview:true});
  ctx.pinTab('a');
  assert.equal(state.tabs[0].pinned, true);
  await ctx.openDiffTab({id:'diff:a', title:'A', source:'a'});
  assert.equal(state.tabs.length, 2);
  ctx.closeTab('diff:a');
  ctx.closeAllTabs(true);
  assert.equal(state.tabs.length, 0);
});

test('a rejected native activation never replays the operation through fallback', async () => {
  const {ctx, events, state} = fixture();
  ctx.Pinkie.workbench.tabLifecycle = {openFile: async () => { throw new Error('activation'); }};
  await assert.rejects(ctx.openFile('a'), /activation/);
  assert.deepEqual(events, []);
  assert.deepEqual(state.tabs, []);
});

function sessionFixture() {
  const saved = new Map();
  const ctx = {
    state: {root:'/repo', tabs:[{path:'a.js'}, {kind:'diff', path:'diff:a.js'}], active:'a.js', expanded:new Set(['src'])},
    store: {get: key => saved.get(key), set: (key, value) => saved.set(key, value)},
    tabsList: {scrollLeft:0, clientWidth:50, scrollWidth:100, classList:{toggle(){}}},
    tabsMore: {hidden:true}, basename: path.basename, activate: name => {ctx.selected = name;},
    Pinkie: {workbench:{}},
  };
  vm.runInNewContext(section('  function persistTabs()', '  const loadingDirs =')
    + section('  function updateTabsOverflow()', "  tabsList.addEventListener('scroll'"), ctx);
  return ctx;
}

test('late tab owner gets the current store, state, activation and strip elements', () => {
  const ctx = sessionFixture();
  const calls = [];
  ctx.Pinkie.workbench.tabLifecycle = Object.fromEntries(
    ['persistTabs','restoreTabs','updateTabsOverflow'].map(name => [name, (...args) => calls.push([name,...args])]));
  ctx.persistTabs();
  ctx.restoreTabs();
  ctx.updateTabsOverflow();
  assert.deepEqual(calls, [
    ['persistTabs',ctx.store,ctx.state], ['restoreTabs',ctx.store,ctx.state,ctx.activate],
    ['updateTabsOverflow',ctx.tabsList,ctx.tabsMore],
  ]);
  assert.equal(ctx.state.tabs.length, 2);
  assert.equal(ctx.tabsMore.hidden, true);
});

test('prior tab owner preserves legacy persistence and overflow without the new methods', () => {
  const ctx = sessionFixture();
  ctx.Pinkie.workbench.tabLifecycle = {openFile(){},persistTabs:true};
  ctx.persistTabs();
  ctx.state.tabs = [];
  ctx.restoreTabs();
  assert.equal(ctx.state.tabs.length, 1);
  assert.equal(ctx.selected, 'a.js');
  ctx.updateTabsOverflow();
  assert.equal(ctx.tabsMore.hidden, false);
});
