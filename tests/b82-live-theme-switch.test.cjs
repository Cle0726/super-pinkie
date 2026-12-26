// B82 · 页面开着时系统深浅色一切换就实时同步：Metre 的过场、启动闪屏、像素猫只认 html[data-pinkie-night]
// （laolao-night.js 按保存的配色 + 系统外观算好再打上），不再自己读 prefers-color-scheme。
// 复发点：保存的是「浅色」、系统是深色时，过场和闪屏被系统外观带成深色；切换深浅色后空闲的猫要等到下次眨眼才换色。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const INJ = 'ui/injections/';
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');

test('B82: Metre 过场的底色只跟 data-pinkie-night 走，保存浅色 + 系统深色时仍是浅色', async t => {
  const {assertNativeLiveTransitionTheme}=await import('./helpers/metre-transition.mjs');
  await assertNativeLiveTransitionTheme(t);
});

test('B82: Metre 原生启动闪屏不靠 @media (prefers-color-scheme: dark) 上深色，只认 data-pinkie-night / data-theme', async () => {
  const {controlStyles} = await import('../tools/study-desk/control-assets.mjs');
  const css = await controlStyles('[data-laolao-splash-metre]');
  assert.match(css, /html\[data-laolao-splash-metre\]:is\(\[data-theme="?dark"?\],\s*\[data-pinkie-night\]\) #laolao-splash\s*\{[^}]*--sp-bg:\s*#131315/,
    '深色闪屏仍由 data-pinkie-night 打开');
  for (const m of css.matchAll(/@media\s*\([^)]*prefers-color-scheme[^)]*\)\s*\{/g)) {
    let depth = 1, i = m.index + m[0].length;
    while (depth && i < css.length) { if (css[i] === '{') depth++; else if (css[i] === '}') depth--; i++; }
    assert.doesNotMatch(css.slice(m.index, i), /#laolao-splash/, '保存浅色 + 系统深色时闪屏会被这段 @media 刷成深色');
  }
});

// Read complete media blocks, including nested @supports/@media rules,
// quoted CSS strings and comments. Do not stop at the first selector's }.
function systemColorSchemeMediaBlocks(css) {
  const blocks = [];
  for (const media of css.matchAll(/@media\b[^{}]*\bprefers-color-scheme\b[^{}]*\{/gi)) {
    let depth = 1, end = media.index + media[0].length, quote = '';
    for (; depth && end < css.length; end++) {
      const ch = css[end];
      if (quote) {
        if (ch === '\\') end++;
        else if (ch === quote) quote = '';
      } else if (ch === '"' || ch === "'") quote = ch;
      else if (ch === '/' && css[end + 1] === '*') {
        const close = css.indexOf('*/', end + 2);
        assert.ok(close >= 0, 'unterminated CSS comment');
        end = close + 1;
      } else if (ch === '{') depth++;
      else if (ch === '}') depth--;
    }
    assert.equal(depth, 0, 'unterminated prefers-color-scheme media block');
    blocks.push(css.slice(media.index, end));
  }
  return blocks;
}

test('B82: Metre 的脚本和样式都不自己读系统外观（统一由 laolao-night.js 判定）', async () => {
  const files = fs.readdirSync(path.join(ROOT, INJ)).filter((f) => /^laolao-metre-.*\.(?:js|css)$/.test(f));
  assert.ok(files.includes('laolao-metre-skin.css') && files.length >= 1);
  for (const file of files) assert.doesNotMatch(read(INJ + file), /prefers-color-scheme/, file);

  // Retired injections are now in the shipped Control UI. Prove the actual
  // Metre, engine and permission button styles are present before auditing them.
  const {controlStyles} = await import('../tools/study-desk/control-assets.mjs');
  const css = await controlStyles('.pk-eng-chip', '.pk-perm-pop__btn', '.pk-perm-q__btn');
  assert.match(css, /\[data-laolao-mode\s*=\s*["']?metre["']?\s*\]/, 'native Metre mode styles');
  const forbidden = /\[data-laolao-mode\s*=\s*["']?metre["']?\s*\]|\.(?:pk-eng-|pk-perm-|pk-metre-)|data-laolao-splash-metre/i;
  const nested = '@media screen and (prefers-color-scheme: dark) { .unrelated { content: "}"; } @supports (display: grid) { .pk-perm-pop__btn { color: red } } }';
  assert.deepEqual(systemColorSchemeMediaBlocks(nested + '.pk-eng-chip { color: blue }'), [nested], 'media audit reads complete nested scope only');
  assert.match(systemColorSchemeMediaBlocks(nested)[0], forbidden, 'native permission negative control');
  for (const block of systemColorSchemeMediaBlocks(css)) {
    assert.doesNotMatch(block, forbidden, 'Metre styles must not override data-pinkie-night with system color scheme');
  }
});

test('B82: 深浅色一切换，空闲的像素猫当场重画，不等下次眨眼', async t => {
  const {nativeCatController} = await import('./helpers/metre-native-cat.mjs');
  const page=await nativeCatController(t);
  const state=await page.evaluate(()=>{
    const p=catProbe, before=p.draws, oldDelay=p.pending?.delay;
    document.documentElement.setAttribute('data-pinkie-night','');
    window.dispatchEvent(new Event('pinkie:night'));
    const fresh=p.pending?.delay;
    p.fire();
    const canvas=document.querySelector('.pk-metre-perch canvas'), actual=[...canvas.getContext('2d').getImageData(0,0,32,32).data];
    const expected=document.createElement('canvas');expected.width=32;expected.height=32;
    const ctx=expected.getContext('2d');
    LaolaoMetreCat.draw(ctx,LaolaoMetreCat.STATES.idle.frames[0],2,{dark:true});
    return {before,draws:p.draws,oldDelay,fresh,actual,expected:[...ctx.getImageData(0,0,32,32).data]};
  });
  assert.ok(state.oldDelay>1000,'切换前空闲猫有长定时器');
  assert.equal(state.fresh,0,'切换后要撤掉长定时器、立刻重画');
  assert.ok(state.draws>state.before,'切换后实际重画');
  assert.deepEqual(state.actual,state.expected,'立即画深色的批准帧');
});
