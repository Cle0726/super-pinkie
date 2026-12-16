import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const obsolete = '\u78a7\u742a\u6a21\u578b';
// Inspect each candidate line separately: regex literals and template expressions on
// earlier lines must not make a later comment look like a quoted string.
function offendingLines(source) {
  let block = false;
  return source.split('\n').flatMap((line, index) => {
    const trimmed = line.trimStart();
    if (block) { if (trimmed.includes('*/')) block = false; return []; }
    if (trimmed.startsWith('/*')) { if (!trimmed.includes('*/')) block = true; return []; }
    if (trimmed.startsWith('//') || !line.includes(obsolete)) return [];
    const tokens = /\/\/[^\n]*|\/\*.*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`/g;
    return [...line.matchAll(tokens)].some(([token]) => !token.startsWith('/') && token.includes(obsolete)) ? [index + 1] : [];
  });
}

test('quoted obsolete labels fail but comments do not', () => {
  assert.deepEqual(offendingLines(`// ${obsolete}\n/* ${obsolete} */\nconst label = "${obsolete}"; // comment\nconst url = "https://example.test/${obsolete}";`), [3, 4]);
});
test('Metre and engine quoted strings do not use the obsolete model label', () => {
  const dirs = [['ui/injections', /^laolao-metre.*\.js$/], ['services/mode-architecture', /^engines.*\.mjs$/]];
  const violations = [];
  for (const [dir, pattern] of dirs) for (const file of fs.readdirSync(dir).filter(name => pattern.test(name))) {
    const source = fs.readFileSync(path.join(dir, file), 'utf8');
    for (const line of offendingLines(source)) violations.push(`${dir}/${file}:${line}`);
  }
  assert.deepEqual(violations, []);
});
