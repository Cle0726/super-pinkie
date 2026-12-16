const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../ui/injections/laolao-workbench.js'), 'utf8');
const start = source.indexOf('  /* ───────── 状态栏');
const end = source.indexOf('  new MutationObserver', start);
assert.ok(start > 0 && end > start);
const script = new vm.Script(source.slice(start, end) + '\n({renderStatus, renderStatusSoon, statusFlash, fitStatus})');

function shell() {
  const noop = () => {};
  const el = () => ({append: noop, addEventListener: noop, dataset: {}});
  const status = {replaceChildren(...children) { this.children = children; }};
  return {
    window: {Pinkie: {}}, status, state: {mode: 'metre'}, document: {documentElement: {hasAttribute: noop, getAttribute: noop}},
    MODE_NAME: {metre: 'Metre'}, findTab: noop, el, icon: el, editor: null,
    heldOf: noop, langName: noop, absolute: noop, openView: noop, togglePanel: noop,
    showQuick: noop, extraStatus: new Map(),
  };
}

test('old packages can render before the native status API loads', () => {
  const env = shell();
  const api = script.runInNewContext(env);
  api.renderStatus();
  assert.equal(env.status.children.length, 2);
  const calls = [];
  env.window.Pinkie.mountWorkbenchStatus = (root, deps) => {
    assert.equal(root, env.status);
    assert.equal(deps.extraStatusItems(), env.extraStatus);
    assert.equal(deps.getState(), env.state);
    assert.equal(deps.isHeld("a"), false);
    calls.push('mount');
    return {
      render: () => calls.push(deps.getEditor()), scheduleRender: () => calls.push('frame'),
      flash: text => calls.push(text), fit: () => calls.push('fit'),
    };
  };
  api.renderStatus();
  env.editor = 'late editor';
  api.renderStatusSoon();
  api.renderStatus();
  api.statusFlash('已保存');
  api.fitStatus();
  assert.deepEqual(calls, ['mount', null, 'frame', 'late editor', '已保存', 'fit']);
});
