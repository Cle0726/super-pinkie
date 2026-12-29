const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// 内核换页走 history.pushState，不发 popstate。常用设置页要跟着页面结构当帧切换，
// 否则进设置会先露出底下的原版旧设置页，离开后本页还盖在聊天上。
test('common settings page follows in-app navigation without waiting for the timer, and stays quiet afterwards', () => {
  let writes = 0;
  let rootHidden = true;
  let selected = 0;
  let onSettingsPage = false;
  let watched;
  const attributes = new Map();
  const label = () => ({textContent: '', firstChild: {nodeType: 3, nodeValue: ''}});
  const labels = {
    root: {get hidden() { return rootHidden; }, set hidden(value) { rootHidden = value; writes += 1; }, style: {}},
    version: label(),
    kernelNote: label(),
  };
  const tabs = [0, 1].map((index) => ({childNodes: [], getAttribute: () => String(selected === index)}));
  const toggle = {querySelectorAll: () => tabs};
  const document = {
    readyState: 'complete', documentElement: {}, addEventListener() {}, querySelectorAll: () => [],
    querySelector: (selector) => (selector === '.config-view-toggle' && onSettingsPage ? toggle : null),
    body: {
      setAttribute(name, value) { attributes.set(name, value); writes += 1; },
      removeAttribute(name) { if (attributes.delete(name)) writes += 1; },
    },
  };
  const window = {
    location: {pathname: '/chat', search: ''}, addEventListener() {},
    Pinkie: {domWatch: {poll() {}, createObserver: (handler) => ({watch(target, options) { watched = {target, options, handler}; }})}},
  };
  const source = fs.readFileSync(path.join(__dirname, '..', 'ui/injections/laolao-settings-user.js'), 'utf8')
    .replace('buildPage();', 'Object.assign(state, labels);');
  vm.runInNewContext(source, {window, document, labels}, {filename: 'laolao-settings-user.js'});

  assert.ok(watched, '要登记页面结构监视');
  // 只看节点增删：动画每帧改的 style / 文字不该叫醒它。
  assert.deepEqual(JSON.parse(JSON.stringify(watched.options)), {childList: true});
  const step = (expectedHidden, what) => {
    watched.handler();
    assert.equal(rootHidden, expectedHidden, what);
    assert.equal(attributes.get('data-pinkie-user-settings'), expectedHidden ? undefined : '1', what);
    // 同一视图再来一批页面变动：不许再写页面，否则会自己触发自己、每帧空转。
    const before = writes;
    watched.handler();
    watched.handler();
    assert.equal(writes, before, what + '：视图没变就不动');
  };

  // 不在设置页时，页面怎么变都不查页面、不写页面。
  const query = document.querySelector;
  document.querySelector = () => { throw new Error('不在设置页不该查页面'); };
  watched.handler();
  document.querySelector = query;

  window.location.pathname = '/settings/general';
  onSettingsPage = true;
  step(false, '进设置');
  selected = 1;
  step(true, '切到高级');
  selected = 0;
  step(false, '切回常用');
  window.location.pathname = '/chat';
  onSettingsPage = false;
  step(true, '离开设置');
});
