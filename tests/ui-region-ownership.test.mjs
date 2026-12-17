// M3-1 region ownership guard:
// 1. Every file in ui/injections/laolao-head.fragment.html must be assigned in ui/injections/regions.json.
// 2. Every file listed in regions.json must exist under ui/injections/.
// 3. No non-owning CSS file may author a selector starting with another region's root selector.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));
const INJECTIONS_DIR = path.join(REPO_ROOT, 'ui/injections');
const REGIONS_PATH = path.join(INJECTIONS_DIR, 'regions.json');
const HEAD_PATH = path.join(INJECTIONS_DIR, 'laolao-head.fragment.html');

function extractTopLevelSelectors(cssText) {
  // A grouping at-rule can contain selectors; declaration-only at-rules cannot.
  // Style rules can also contain nested selectors, so keep reading after ';'.
  const groupRule = /^@(?:media|supports|container|layer|scope|starting-style|(?:-moz-)?document)\b/i;
  // Keep strings and escapes intact: a comma or brace inside either is literal.
  const tokens = /\/\*.*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\\.|[^\\/"'()[\]{},;]+|./gs;
  const selectors = [];
  const parts = [];
  let part = '';
  let brackets = 0;
  let skipDepth = 0;
  for (const [token] of cssText.matchAll(tokens)) {
    if (token.startsWith('/*')) continue;
    if (token === '(' || token === '[') brackets += 1;
    if (token === ')' || token === ']') brackets -= 1;
    if (brackets || !['{', '}', ',', ';'].includes(token)) {
      if (!skipDepth) part += token;
      continue;
    }
    if (skipDepth) {
      if (token === '{') skipDepth += 1;
      if (token === '}') skipDepth -= 1;
      continue;
    }

    if (token === ',' || token === '{') parts.push(part.trim());
    part = '';
    if (token === ',') continue;
    if (token === '{') {
      const first = parts[0];
      if (first.startsWith('@')) {
        if (!groupRule.test(first)) skipDepth = 1;
      } else if (/^--[^:]+:/.test(first)) {
        skipDepth = 1; // A custom property's value can itself be a block.
      } else {
        selectors.push(...parts.filter(Boolean));
      }
    }
    parts.length = 0;
  }
  return selectors;
}

function selectorStartsWithRoot(selector, root) {
  if (!selector.startsWith(root)) return false;
  const next = selector[root.length];
  return next === undefined || /[\s>+~:.[,\[]/.test(next);
}

test('conditional selector lists keep every root after a pseudo-class, in either order', () => {
  const local = '.pk-whiteboard:hover';
  const foreign = '.sidebar-shell > .row';
  for (const list of [[local, foreign], [foreign, local]]) {
    const rule = `${list.join(', ')} { color: red; }`;
    for (const css of [
      rule,
      `@media (max-width: 820px) { ${rule} }`,
      `@supports (display: grid) { @media (hover: hover) { ${rule} } }`,
    ]) {
      const selectors = extractTopLevelSelectors(css);
      assert.deepEqual(selectors, list, css);
      assert.deepEqual(selectors.filter((s) => selectorStartsWithRoot(s, '.sidebar-shell')), [foreign]);
    }
  }
});

test('commas in selector arguments, attributes and escapes do not start new roots', () => {
  const local = [
    '.pk-whiteboard:is(.item, .sidebar-shell .row, :not(.a, .b))',
    '.pk-whiteboard[data-label="}, .sidebar-shell .item, {"]',
    String.raw`.pk-whiteboard\, .sidebar-shell .item`,
  ];
  const css = `/* .sidebar-shell {} */ ${local.join(', ')} { color: red; }`;
  assert.deepEqual(extractTopLevelSelectors(css), local);
});

test('conditional groups survive declaration blocks, strings and non-selector at-rules', () => {
  const css = `
    @layer base, panels;
    @font-face { font-family: "A, B"; src: local("A"); }
    @layer panels {
      .pk-whiteboard::after { content: "}; .sidebar-shell {"; }
      @container (width > 300px) { .sidebar-shell:focus-visible { color: red; } }
    }
    .pk-whiteboard-entry { color: black; }
  `;
  assert.deepEqual(extractTopLevelSelectors(css), [
    '.pk-whiteboard::after', '.sidebar-shell:focus-visible', '.pk-whiteboard-entry',
  ]);
});

test('nested style rules are read, but a custom property block is not a rule list', () => {
  const css = `.pk-whiteboard {
    --sample: { .sidebar-shell { color: red; } };
    color: black;
    & .item:hover, & .item:focus { color: blue; }
  }`;
  assert.deepEqual(extractTopLevelSelectors(css), ['.pk-whiteboard', '& .item:hover', '& .item:focus']);
});

test('regions.json covers every injection file in laolao-head.fragment.html and all paths exist', () => {
  const config = JSON.parse(fs.readFileSync(REGIONS_PATH, 'utf8'));
  const head = fs.readFileSync(HEAD_PATH, 'utf8');
  const headFiles = [...new Set([...head.matchAll(/(?:href|src)="\/([^"?]+)(?:\?[^"]*)?"/g)].map((m) => m[1]))];

  const mapped = new Set();
  const missingOnDisk = [];
  for (const region of config.regions) {
    for (const file of region.files) {
      mapped.add(file);
      const full = path.join(INJECTIONS_DIR, file);
      if (!fs.existsSync(full)) missingOnDisk.push(`${region.id}:${file}`);
    }
  }

  const unmapped = headFiles.filter((f) => !mapped.has(f));
  assert.deepEqual(unmapped, [], `head fragment files missing from regions.json: ${unmapped.join(', ')}`);
  assert.deepEqual(missingOnDisk, [], `files in regions.json missing on disk: ${missingOnDisk.join(', ')}`);
});

test('non-owning CSS files must not start selectors with another region root selector', () => {
  const config = JSON.parse(fs.readFileSync(REGIONS_PATH, 'utf8'));
  const commonCss = new Set(config.commonCrossCuttingCss || []);
  const cssFiles = fs.readdirSync(INJECTIONS_DIR).filter((f) => f.endsWith('.css')).sort();

  const violations = [];
  for (const cssFile of cssFiles) {
    if (commonCss.has(cssFile)) continue;
    const text = fs.readFileSync(path.join(INJECTIONS_DIR, cssFile), 'utf8');
    const selectors = extractTopLevelSelectors(text);

    for (const region of config.regions) {
      if (!region.rootSelectors || region.rootSelectors.length === 0) continue;
      const owners = new Set([...(region.files || []), ...(region.allowedCrossRegionCss || [])]);
      if (owners.has(cssFile)) continue;

      for (const sel of selectors) {
        for (const root of region.rootSelectors) {
          if (selectorStartsWithRoot(sel, root)) {
            violations.push(`${cssFile} -> forbidden selector "${sel}" (owned by region "${region.id}" root "${root}")`);
          }
        }
      }
    }
  }

  assert.deepEqual(violations, [], `CSS region ownership violations:\n${violations.join('\n')}`);
});
