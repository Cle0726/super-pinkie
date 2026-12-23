// PLAN 2.9: native behavior and stripModel now execute against the packaged
// Control UI in tool-images-e2e.test.mjs; the Product stylesheet/viewer remain.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ROOT = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');

test('retained tool image styling and viewer keep the 40px contract', () => {
  const viewer = read('ui/injections/laolao-image-viewer.js');
  assert.match(viewer, /window\.__laolaoImageViewer = \{ open, close \};/);
  const head = read('ui/injections/laolao-head.fragment.html');
  assert.doesNotMatch(head, /laolao-tool-images\.js\?v=/);
  assert.match(head, /laolao-tool-images\.css\?v=/);
  const css = read('ui/injections/laolao-tool-images.css');
  assert.match(css, /width: 40px; height: 40px;/);
});
