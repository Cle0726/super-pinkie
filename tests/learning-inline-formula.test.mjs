import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

// The inline injection needs a live DOM, so only its plot-formula block is evaluated here.
const source = fs.readFileSync(new URL('../ui/injections/laolao-learning-inline.js', import.meta.url), 'utf8');
const block = source.match(/\/\/ plot-formula:start[^\n]*\n([\s\S]*?)\s*\/\/ plot-formula:end/);
assert.ok(block, 'plot-formula block present');
const plotFormula = vm.runInNewContext(`${block[1]}\nplotFormula`, {Math, Number});

test('function_plot formula is simplified like the native card (cle-core#568)', () => {
  assert.equal(plotFormula('quadratic', {a: 1, b: -1, c: -2}), 'f(x) = x² − x − 2');
  assert.equal(plotFormula('quadratic', {a: 2, b: 0, c: 3.5}), 'f(x) = 2x² + 3.5');
  assert.equal(plotFormula('quadratic', {a: -1, b: 0.5, c: 0}), 'f(x) = −x² + 0.5x');
  assert.equal(plotFormula('quadratic', {a: 0, b: 0, c: 0}), 'f(x) = 0');
  assert.equal(plotFormula('linear', {a: 1, b: -3}), 'f(x) = x − 3');
  assert.equal(plotFormula('sine', {a: 1, b: 2, c: -1}), 'f(x) = sin(2x − 1)');
  assert.equal(plotFormula('sine', {a: -2.5, b: 1, c: 0}), 'f(x) = −2.5 sin(x)');
  assert.equal(plotFormula('sine', {a: -0, b: 2, c: 3}), 'f(x) = 0');
  assert.equal(plotFormula('sine', {a: 0.99999, b: -1, c: 2}), 'f(x) = sin(−x + 2)');
  assert.equal(plotFormula('sine', {a: 2, b: 0, c: -1}), 'f(x) = 2 sin(−1)');
  assert.equal(plotFormula('linear', {a: 0, b: -1}), 'f(x) = −1');
  assert.equal(plotFormula('quadratic', {a: 0.99999, b: 1 / 3, c: 0}), 'f(x) = x² + 0.3333x');
});

test('the draw path uses the helper instead of the raw template', () => {
  assert.match(source, /formula\.textContent = plotFormula\(definition\.family, \{a, b, c\}\);/);
  assert.doesNotMatch(source, /\$\{pretty\(a\)\}x² \+ \$\{pretty\(b\)\}x/);
});
