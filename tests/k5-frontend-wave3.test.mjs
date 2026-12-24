import test from 'node:test';
import {controlStyles} from '../tools/study-desk/control-assets.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('phrases chrome sanitizer replaces openclaw.json subtitle and openclaw-slack-router leak', async () => {
  const {translateCases, closePhrases} = await import('./helpers/native-phrases-real.mjs');
  try {
    const inputs = ['编辑 openclaw.json', 'Edit openclaw.json', 'openclaw-slack-router'];
    const results = await translateCases(inputs.map(value => ({value, html:'<div class="cfg-field__help"></div>'})));
    assert.deepEqual(results.map(result=>result.text), ['编辑本地高级配置文件。', '编辑本地高级配置文件。', 'cle-slack-router']);
  } finally { await closePhrases(); }
});

test('3-column markdown tables reserve 108px minimum cell width with break-word to avoid narrow word splitting', () => {
  const css = read('ui/injections/laolao-redesign.css');
  assert.match(css, /\.chat-group\.assistant \.chat-text :is\(th, td\) \{\s*overflow-wrap: break-word;/);
  assert.match(css, /table:has\(tr > :nth-child\(3\)\) :is\(th, td\) \{ min-width: 108px; \}/);
});

test('dark-mode stylesheets support html[data-pinkie-night]', async () => {
  const {controlStyles}=await import('../tools/study-desk/control-assets.mjs');
  const feedback=await controlStyles('.pinkie-feedback-modal');
  assert.match(feedback,/html\[data-pinkie-night\] \.pinkie-feedback-modal/,'native feedback dark selector');
  const rel='ui/injections/laolao-tool-stream.css';
  assert.match(read(rel),/data-pinkie-night/,`missing data-pinkie-night in ${rel}`);
});

test('native command and model setup styles support data-pinkie-night', async () => {
  const css = await controlStyles('.laolao-composer-bang__command', '.pinkie-model-setup__danger');
  const selectors = [...css.matchAll(/([^{}]+)\{/g)].map(match => match[1]);
  for (const target of ['.laolao-composer-bang__command', '.pinkie-model-setup__danger']) {
    assert.ok(selectors.some(selector => selector.includes('[data-pinkie-night]') && selector.includes(target)), target);
  }
});
