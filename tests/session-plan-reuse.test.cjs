const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

test('selection can reuse a just-loaded plan, but running sessions and explicit refresh still read', async () => {
  const source = fs.readFileSync(path.resolve(__dirname, '../ui/injections/laolao-run-status.js'), 'utf8');
  let poll, running = false;
  const location = {href: 'http://localhost/chat?session=agent:main:one'};
  const plans = [];
  const window = {
    addEventListener() {},
    Pinkie: {domWatch: {poll(fn) { poll = fn; }}},
    __laolaoSidebar: {async gwRequest(method, params) {
      if (method === 'pinkie.plan.get') plans.push(params.sessionKey);
      return {active: running};
    }},
  };
  const pane = {active: true, recentSessionPlan: key => key.endsWith('two') ? undefined : null};
  const document = {
    addEventListener() {}, querySelector() { return null; },
    documentElement: {getAttribute: () => null},
    querySelectorAll: () => [pane],
  };
  vm.runInNewContext(source, {window, location, document, URL, HTMLElement: class {}, requestAnimationFrame() {}});
  async function select(key) {
    location.href = 'http://localhost/chat?session=' + key;
    poll();
    await new Promise(resolve => setImmediate(resolve));
  }
  await select('agent:main:one');
  assert.deepEqual(plans, []);
  await window.__pinkieRunStatus.refresh();
  await select('agent:main:two');
  running = true;
  await select('agent:main:three');
  assert.deepEqual(plans, ['agent:main:one', 'agent:main:two', 'agent:main:three']);
});
