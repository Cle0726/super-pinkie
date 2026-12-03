import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('sidebar autohide aligns desktop threshold to 1100px and handles 收起侧边栏 + unrestricted mode', () => {
  const js = read('ui/injections/laolao-sidebar-autohide.js');
  assert.match(js, /const desktop = \(\) => innerWidth > 1100/);
  assert.match(js, /aria-label="收起侧边栏"/);
  assert.match(js, /chat\|project\|thinking\|learning\|unrestricted/);
});

test('classic shell excludes collapsed sidebar from 258px grid track and clamps footer overflow menu height', () => {
  const css = read('ui/injections/laolao-classic-shell.css');
  const js = read('ui/injections/laolao-classic-shell.js');
  assert.match(css, /\.shell\.shell--chat:not\(:has\(> \.shell-nav \.sidebar\.sidebar--collapsed\)\)/);
  assert.match(css, /\.laolao-footer-overflow\s*\{[^}]*max-height:\s*calc\(100vh - 24px\);[^}]*overflow-y:\s*auto;/s);
  assert.match(js, /footerMenu\.style\.maxHeight\s*=\s*`\$\{Math\.max\(140,\s*window\.innerHeight - bottom - 12\)\}px`/);
  assert.match(js, /laolao:modechange.*setTimeout\(ensureComposerBrand,\s*250\)/);
});

test('mode menu hides stray dropdown arrow on unselected options', () => {
  const css = read('ui/injections/laolao-mode-menu-fx.css');
  assert.match(css, /\.laolao-mode-menu__option\[aria-checked="false"\]\s+\.laolao-mode-button__arrow\s*\{\s*display:\s*none;\s*\}/);
});

test('metre prompt binds hanging punctuation to previous character to prevent leading orphan comma', () => {
  const js = read('ui/injections/laolao-metre-home.js');
  assert.match(js, /NO_START\s*=\s*\/\^\[，。！？、；：/);
  assert.match(js, /whiteSpace = 'nowrap'/);
});
