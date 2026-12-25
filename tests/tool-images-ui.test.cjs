// PLAN 2.9: native behavior and stripModel now execute against the packaged
// Control UI in tool-images-e2e.test.mjs; the legacy stylesheet is retired.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ROOT = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');

test('native tool image styling keeps the 40px contract', async () => {
  // Viewer bridge and interactions now run in tool-images-e2e.test.mjs.
  const head = read('ui/injections/laolao-head.fragment.html');
  assert.doesNotMatch(head, /laolao-tool-images\.js\?v=/);
  assert.doesNotMatch(head, /laolao-image-viewer\.js\?v=/);
  assert.doesNotMatch(head, /laolao-tool-images\.css\?v=/);
  const {controlStyles} = await import('../tools/study-desk/control-assets.mjs');
  const css = await controlStyles('.pinkie-tool-thumb');
  const rule = css.match(/\.pinkie-tool-thumb\s*\{([^}]+)\}/)?.[1];
  assert.ok(rule, 'native tool image thumbnail rule ships');
  assert.match(rule, /(?:^|;)\s*width:\s*40px(?:;|$)/);
  assert.match(rule, /(?:^|;)\s*height:\s*40px(?:;|$)/);
});
