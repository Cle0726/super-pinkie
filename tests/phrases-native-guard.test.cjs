const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../ui/injections/laolao-phrases.js'), 'utf8');

function inject(Pinkie) {
  const listeners = [];
  const window = {Pinkie, addEventListener: name => listeners.push(name)};
  const document = {readyState: 'loading', addEventListener: name => listeners.push(name)};
  vm.runInNewContext(source, {window, document});
  return listeners;
}

test('phrases leaves the native implementation in sole control', () => {
  assert.deepEqual(inject({phrases: {}}), []);
});

test('phrases still registers legacy localization without a native implementation', () => {
  for (const pinkie of [undefined, {}, {phrases: false}]) {
    assert.deepEqual(inject(pinkie), ['laolao:modechange', 'DOMContentLoaded']);
  }
});
