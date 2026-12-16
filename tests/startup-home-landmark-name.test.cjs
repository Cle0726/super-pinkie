'use strict';
// Exercise the greeting section of mount only, without the app, recent-work list or services.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../ui/injections/laolao-startup-home.js'), 'utf8');
const mount = source.indexOf('const mount = () => {');
const start = source.indexOf("const main = document.querySelector('.chat-main')", mount);
const end = source.indexOf('let list = Array.from(main.children)', start);
assert.ok(mount >= 0 && start > mount && end > start);

function fixture() {
  const writes = [];
  function element(tag) {
    const attributes = new Map();
    return {
      tag, children: [],
      get firstChild() { return this.children[0] ?? null; },
      append(child) { this.children.push(child); },
      insertBefore(child, before) { assert.equal(before, this.firstChild); this.children.unshift(child); },
      querySelector(selector) {
        for (const child of this.children) {
          if (selector === child.tag || selector === '.' + child.className) return child;
          const found = child.querySelector(selector);
          if (found) return found;
        }
        return null;
      },
      getAttribute(key) { return attributes.get(key) ?? null; },
      setAttribute(key, value) { writes.push(key); attributes.set(key, value); },
    };
  }
  const main = element('main');
  let selected;
  const root = {getAttribute: key => key === 'data-laolao-mode' ? selected : null};
  const render = vm.runInNewContext("() => {" + source.slice(start, end) + "}", {
    document: {documentElement: root, createElement: element, querySelector: key => key === '.chat-main' ? main : null},
    root, mode: () => selected, clock: () => 0, random: () => 0, greetingCache: {},
    requestFestival() {}, todayFestival: () => null, greeting: mode => '合成问候 ' + mode,
  });
  return mode => {
    selected = mode;
    writes.length = 0;
    render();
    assert.equal(main.children.length, 1);
    const home = main.firstChild;
    assert.equal(home.tag, 'section');
    const heading = home.querySelector('h2');
    assert.equal(heading.textContent, '合成问候 ' + mode);
    return {home, heading, name: home.getAttribute('aria-label'), writes: writes.slice()};
  };
}

for (const [from, to, before, after] of [
  ['chat', 'metre', '碧琪的首页', '首页'],
  ['metre', 'chat', '首页', '碧琪的首页'],
  ['chat', 'thinking', '碧琪的首页', '碧琪的首页'],
]) {
  test('B11: the reused home landmark agrees with a fresh ' + from + ' → ' + to + ' greeting', () => {
    const render = fixture();
    const first = render(from);
    assert.equal(first.name, before);
    const fresh = fixture()(to);
    assert.equal(fresh.name, after);
    const next = render(to);
    assert.equal(next.home, first.home);
    assert.equal(next.heading, first.heading);
    assert.equal(next.name, fresh.name);
    assert.deepEqual(next.writes, before === after ? [] : ['aria-label']);
    assert.deepEqual(render(to).writes, []);
    assert.equal(render(from).name, before);
  });
}
