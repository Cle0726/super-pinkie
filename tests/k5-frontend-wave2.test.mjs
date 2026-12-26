import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('native sidebar autohide preserves 1100px threshold, card linger and actual content translation', {timeout:240000}, async () => {
  const {controlAssets}=await import('../tools/study-desk/control-assets.mjs');
  const {root,entry}=await controlAssets();
  const nativeEntry=fs.readFileSync(path.join(root,entry),'utf8');
  // Preserve the original supported-mode guard assertion on the shipped
  // native artifact. Actual threshold/collapse/slide checks run below.
  assert.match(nativeEntry,/chat\|project\|thinking\|learning\|unrestricted/);
  const {checkSidebarAutohide}=await import('./helpers/native-sidebar-autohide-check.mjs');
  const rows=await checkSidebarAutohide();
  assert.equal(rows.length,2);
  for(const {theme,diffPercent,states} of rows){
    assert.equal(states.boundary.auto,null);
    assert.equal(states.aboveBoundary.auto,'1');
    assert.equal(states.closing.card,'1');
    assert.equal(states.closing.collapsed,false);
    assert.equal(states.closed.collapsed,true);
    assert.ok(states.shift.some(frame=>frame.thread&&frame.to==='translateX(0)'));
    assert.deepEqual(states.guards.map(x=>[x.mode,x.intercepted]),[
      ['chat',true],['project',true],['thinking',true],['learning',true],['unrestricted',true],['metre',false],
    ]);
    if(diffPercent!==null)assert.ok(diffPercent<=0.1);
    console.log('sidebar autohide',theme,diffPercent===null?'native-only after retirement':diffPercent+'%');
  }
});

test('classic shell excludes collapsed sidebar from 258px grid track and clamps footer overflow menu height', async () => {
  const css = await (await import('./helpers/native-classic-shell-css.mjs')).nativeClassicShellCss();
  const js = read('ui/injections/laolao-classic-shell.js');
  assert.match(css, /\.shell\.shell--chat:not\(:has\(>\.shell-nav \.sidebar\.sidebar--collapsed\)\)/);
  assert.match(css, /\.laolao-footer-overflow\s*\{[^}]*max-height:\s*calc\(100vh - 24px\);[^}]*overflow-y:\s*auto;/s);
  assert.match(js, /footerMenu\.style\.maxHeight\s*=\s*`\$\{Math\.max\(140,\s*window\.innerHeight - bottom - 12\)\}px`/);
  assert.match(js, /laolao:modechange.*setTimeout\(ensureComposerBrand,\s*250\)/);
});

test('mode menu hides stray dropdown arrow on unselected options', async () => {
  const {rules}=await (await import('./helpers/native-mode-menu-style.mjs')).nativeModeMenuStyle();
  assert.ok(rules.some(r=>r.selector.includes('.laolao-mode-menu__option[aria-checked="false"] .laolao-mode-button__arrow')&&r.decl.display==='none'));
});

test('metre prompt binds hanging punctuation to previous character to prevent leading orphan comma', async t => {
  const {nativeHomePage}=await import('./helpers/native-metre-home.mjs');
  const page=await nativeHomePage(t);
  const actual=await page.evaluate(()=>{
    const home=__pinkieMetreHome, line=document.querySelector('.pk-metre-prompt__text');
    const results=[];
    for(let i=0;i<100;i++){
      home.show();
      const groups=[...line.querySelectorAll('[data-pk-no-break="1"]')];
      results.push(...groups.map(g=>({text:g.textContent,whiteSpace:getComputedStyle(g).whiteSpace,children:g.children.length})));
    }
    return results;
  });
  assert.ok(actual.length>0,'real generated punctuation groups');
  for(const group of actual){assert.ok(group.children>=2);assert.match(group.text,/[，。！？、；：）》」』】…—.,!?;:)]$/);assert.equal(group.whiteSpace,'nowrap');}
});
