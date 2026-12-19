// Mini-DOM distinguishes window capture (open layers) from the document shortcut opener.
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
    const capture = document.createElement('div');
    document.addEventListener = document.body.addEventListener.bind(document.body);
    document.removeEventListener = document.body.removeEventListener.bind(document.body);
    const window = {
      addEventListener: capture.addEventListener.bind(capture), removeEventListener: capture.removeEventListener.bind(capture),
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

    const escape = (target, extra = {}) => capture.dispatch('keydown', {target, key: 'Escape', ...extra});
    assert.notEqual(escape(document.activeElement, {isComposing: true}).defaultPrevented, true);
    assert.notEqual(escape(document.body).defaultPrevented, true);
    assert.ok(document.querySelector('.pinkie-shortcuts'));
    assert.equal(escape(document.activeElement).defaultPrevented, true);
    assert.equal(document.querySelector('.pinkie-shortcuts'), null);
    assert.equal(document.querySelector('.pinkie-art-search')?.value, 'draft abc');
    assert.equal(window.PinkieArtifacts.library.state.query, 'draft abc');

    escape(search);
    assert.equal(document.querySelector('.pinkie-art-page'), null);
    assert.equal(window.PinkieArtifacts.library, null);
  });
}
