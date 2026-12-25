const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

test('native splash FX ships its assets and preserves support, focus, exit and cleanup contracts', {timeout:120000}, async () => {
  await (await import('./helpers/native-splash-fx.mjs')).checkNativeSplashFx();
});

test('retained production startup claims the native FX once, after first paint', {timeout:120000}, async () => {
  await (await import('./helpers/native-splash-fx.mjs')).checkNativeSplashCold();
});

test('first paint stays CSS-only: blurred art that focuses by itself and letters split before paint', async () => {
  await (await import('./helpers/native-splash-style.mjs')).checkSplashPaint();

  const bootstrap = read('ui/injections/laolao-handoff-bootstrap.js');
  assert.match(bootstrap, /prefers-reduced-motion: reduce/);
  assert.match(bootstrap, /letter\.style\.setProperty\("--i", String\(index\)\)/);
  assert.match(bootstrap, /title\.removeAttribute\("aria-label"\);\s*title\.textContent = details\.label;/);
  // 拆字的脚本是同步脚本，跟在开屏标记后面，所以首帧就已经拆好。
  assert.match(read('tools/ui-parity/bundle.py'), /laolao-handoff-bootstrap\.js\?v=@hash/);
  assert.doesNotMatch(read('ui/injections/laolao-body.fragment.html'), /<script/);
});

test('splash.js hands the cold start to the FX only after first paint and keeps every gate', () => {
  const splash = read('ui/injections/laolao-splash.js');
  assert.match(splash, /window\.requestAnimationFrame\(\(\) => \{[\s\S]*?requestIdleCallback\(startFx, \{timeout: 400\}\)/);
  assert.match(splash, /if \(completed \|\| splashFx \|\| switching(?: \|\| metre)?\) return;/);
  assert.match(splash, /onImpact: \(\) => \{ fxEntered = true; motion\.enter\(\); \}/);
  assert.match(splash, /if \(splashFx\?\.active\) \{/);
  for (const gate of [/elapsed >= 6500/, /loginReady\(now\) && elapsed >= 5000/, /\}, 30000\);/, /const minimum = motion\.reduced\(\) \? 400 : switching \? 700 : 2600/]) {
    assert.match(splash, gate);
  }
});

test('both installers carry the retained startup controller with no duplicate splash FX head script', () => {
  const head = require('./fixtures/shared-ui.cjs').sharedUi({'entries': ['laolao-splash.js'], 'assets': []});
  assert.ok(!head.includes('laolao-splash-fx.js?v=@hash'));
  // Actual compiled API availability and draw behavior are verified above.
});
