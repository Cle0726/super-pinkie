import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('phrases chrome sanitizer replaces openclaw.json subtitle and openclaw-slack-router leak', () => {
  const js = read('ui/injections/laolao-phrases.js');
  assert.match(js, /\(\?:编辑\|Edit\)\\s\*openclaw\\\.json/);
  assert.match(js, /编辑本地高级配置文件/);
  assert.match(js, /openclaw-slack-router/);
  assert.match(js, /cle-slack-router/);
});

test('3-column markdown tables reserve 108px minimum cell width with break-word to avoid narrow word splitting', () => {
  const css = read('ui/injections/laolao-redesign.css');
  assert.match(css, /\.chat-group\.assistant \.chat-text :is\(th, td\) \{\s*overflow-wrap: break-word;/);
  assert.match(css, /table:has\(tr > :nth-child\(3\)\) :is\(th, td\) \{ min-width: 108px; \}/);
});

test('five dark-mode injection stylesheets support html[data-pinkie-night]', () => {
  for (const rel of [
    'ui/injections/laolao-composer-bang.css',
    'ui/injections/laolao-feedback.css',
    'ui/injections/laolao-game-loadout.css',
    'ui/injections/laolao-model-setup.css',
    'ui/injections/laolao-tool-stream.css',
  ]) {
    const css = read(rel);
    assert.match(css, /data-pinkie-night/, `missing data-pinkie-night in ${rel}`);
  }
});
