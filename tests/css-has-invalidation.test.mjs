import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const INJECTIONS_DIR = path.resolve(import.meta.dirname, '..', 'ui', 'injections');

function readCssFiles() {
  return fs
    .readdirSync(INJECTIONS_DIR)
    .filter((name) => name.endsWith('.css'))
    .map((name) => ({
      name,
      css: fs.readFileSync(path.join(INJECTIONS_DIR, name), 'utf8').replace(/\/\*[\s\S]*?\*\//g, ''),
    }));
}

test('no universal :has(...) or broad table:has(...) td/th selectors in UI injections', () => {
  const offenders = [];
  for (const { name, css } of readCssFiles()) {
    for (const match of css.matchAll(/([^{};]+)\{/g)) {
      const prelude = match[1].trim().replace(/\s+/g, ' ');
      if (!prelude.includes(':has(') || prelude.startsWith('@')) continue;
      if (/(?<![,(])\s:has\(/.test(prelude)) {
        offenders.push(`${name}: universal :has() -> ${prelude}`);
      }
      if (/table:has\([^)]*\)\s*:is\([^)]*(?:th|td)[^)]*\)/.test(prelude)) {
        offenders.push(`${name}: table:has() targeting th/td -> ${prelude}`);
      }
    }
  }
  assert.deepEqual(offenders, []);
});

test('laolao-redesign.css narrows wide-bubble :has() to direct children of .chat-text', () => {
  const css = fs.readFileSync(path.join(INJECTIONS_DIR, 'laolao-redesign.css'), 'utf8');
  assert.doesNotMatch(css, /\.chat-text\s+:is\(ul,\s*ol,\s*table/);
  assert.match(css, /\.chat-text\s*>\s*:is\(ul,\s*ol,\s*table,\s*pre,\s*\.code-block-wrapper/);
});

test('a reply that is only a JSON block still widens its bubble', () => {
  // The kernel renders fenced JSON as details.json-collapse > .code-block-wrapper,
  // so a direct-child selector has to name the details element.
  const css = fs.readFileSync(path.join(INJECTIONS_DIR, 'laolao-redesign.css'), 'utf8');
  assert.match(css, /\.chat-text\s*>\s*:is\([^)]*\.json-collapse[^)]*\)\)\s*\{/);
});
