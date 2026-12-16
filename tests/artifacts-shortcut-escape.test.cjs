// 作品库和快捷键一览都在 document 上监听按键；stopPropagation 不会跳过同一节点的其他监听器。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {createDocument} = require('./fixtures/mini-dom.cjs');

const source = fs.readFileSync(path.join(__dirname, '../ui/injections/laolao-artifacts.js'), 'utf8');

for (const [platform, modifier] of [['Win32', 'ctrlKey'], ['MacIntel', 'metaKey']]) {
  test(`${platform}：第一次 Esc 只关快捷键一览，保留作品搜索，第二次才关作品库`, async () => {
    const document = createDocument();
    // mini-dom 仅元素实现了事件分发与监听器移除，让两个监听器共用同一个节点。
    document.addEventListener = document.body.addEventListener.bind(document.body);
    document.removeEventListener = document.body.removeEventListener.bind(document.body);
    const window = {
      addEventListener() {}, removeEventListener() {},
      __laolaoSidebar: {mode: 'chat', gwRequest: async () => ({ok: true, items: []})},
    };
    vm.runInNewContext(source, {
      document, window, navigator: {platform}, requestAnimationFrame() {},
      setInterval() {}, clearInterval() {}, setTimeout: fn => fn(), clearTimeout() {},
    });

    window.PinkieArtifacts.open();
    const search = document.querySelector('.pinkie-art-search');
    search.value = 'draft abc';
    search.oninput();
    search.dispatch('keydown', {key: '/', code: 'Slash', [modifier]: true});
    await new Promise(setImmediate);
    assert.ok(document.querySelector('.pinkie-shortcuts'));

    assert.equal(search.dispatch('keydown', {key: 'Escape'}).defaultPrevented, true);
    assert.equal(document.querySelector('.pinkie-shortcuts'), null);
    assert.equal(document.querySelector('.pinkie-art-search')?.value, 'draft abc');
    assert.equal(window.PinkieArtifacts.library.state.query, 'draft abc');

    search.dispatch('keydown', {key: 'Escape'});
    assert.equal(document.querySelector('.pinkie-art-page'), null);
    assert.equal(window.PinkieArtifacts.library, null);
  });
}
