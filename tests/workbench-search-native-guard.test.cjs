const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../ui/injections/laolao-workbench.js'), 'utf8');
const start = source.indexOf('  function toggleChip(');
const end = source.indexOf('  function renderScm()', start);
assert.ok(start > 0 && end > start);
const draw = new vm.Script(source.slice(start, end) + '\nrenderSearch();');

function shell(search) {
  const noop = () => {};
  const el = (tag, className) => ({
    tag, className, children: [], append(...nodes) { this.children.push(...nodes); },
    classList: {toggle: noop}, addEventListener: noop, replaceChildren: noop,
  });
  return {
    window: {Pinkie: {workbench: {search}}},
    sideBody: el('div'), state: {tabs: [], search: {query: 'hello'}},
    sessionLoadGeneration: 7, el, button: el, icon: noop, fileIcon: noop,
    basename: noop, dirname: noop, debounce: fn => fn, rpc: noop, toast: noop,
    openFile: noop, findTab: noop, reloadTab: noop, refreshGit: noop, renderSide: noop,
  };
}

test('native search receives the live host and exclusively owns the search pane', () => {
  const calls = [];
  const host = shell({render: ctx => calls.push(ctx)});
  draw.runInNewContext(host);
  assert.equal(calls.length, 1);
  const [ctx] = calls;
  for (const key of ['sideBody', 'state', 'openFile', 'findTab', 'reloadTab', 'refreshGit', 'rpc']) {
    assert.equal(ctx[key], host[key]);
  }
  assert.equal(ctx.rerenderSide, host.renderSide);
  assert.equal(ctx.generation(), 7);
  host.sessionLoadGeneration++;
  assert.equal(ctx.generation(), 8);
  assert.equal(host.sideBody.children.length, 0);
});

test('an old core or incomplete namespace still renders the original search fields', () => {
  for (const search of [undefined, {}, {render: false}]) {
    const host = shell(search);
    draw.runInNewContext(host);
    assert.equal(host.sideBody.children.length, 1);
    assert.equal(host.sideBody.children[0].className, 'pk-wb-search');
  }
});
