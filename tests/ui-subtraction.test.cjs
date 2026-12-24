const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const read=name=>fs.readFileSync(path.join(__dirname,'..',name),'utf8');

test('UI subtraction keeps features while compacting sidebar and composer',()=>{
  const css=read('ui/injections/laolao-ui-subtraction.css');
  assert.match(css,/grid-template-columns: 238px minmax\(0, 1fr\)/);
  assert.match(css,/\.shell\.shell--chat\.shell--nav-collapsed[\s\S]*grid-template-columns: var\(--shell-nav-rail-width, 78px\) minmax\(0, 1fr\)/);
  assert.match(css,/:has\(\.sidebar\.sidebar--collapsed\)[\s\S]*\.shell\.shell--chat/);
  assert.match(css,/:not\(\[data-laolao-workspace-split="1"\]\):not\(\[data-laolao-workspace-dock="1"\]\)/);
  assert.match(css,/#laolao-session-manager \.sidebar-recent-session/);
  assert.match(css,/\.session-row-trail[\s\S]*display: none/);
  assert.match(css,/\.agent-chat__composer-actions[\s\S]*display: flex/);
  assert.doesNotMatch(css,/display:\s*none[^}]*agent-chat__composer-actions/);
});

test('decorative percentages are hidden but native progress implementation remains installed', {timeout:180000}, async()=>{
  const css=read('ui/injections/laolao-ui-subtraction.css');
  assert.match(css,/\.laolao-splash__percentage/);
  assert.match(css,/\.laolao-mode-transition__percentage/);
  const {withNativeProgress}=await import('./helpers/native-progress-check.mjs');
  await withNativeProgress(async({page})=>{
    const result=await page.evaluate(()=>window.Pinkie.enginesSync.publicProgress.migratePublicProgressSettings({chatShowThinking:false,chatShowToolCalls:false,chatPersistCommentary:false},null));
    assert.equal(result.settings.chatShowToolCalls,true);
  });
});

test('all feature notices share the sidebar toast outlet',()=>{
  const sidebar=read('ui/injections/laolao-sidebar.js');
  const deep=read('ui/injections/laolao-deep-think.js');
  const compact=read('ui/injections/laolao-context-compact.js');
  assert.match(sidebar,/window\.__laolaoToast = toast/);
  assert.match(sidebar,/addEventListener\("laolao:toast"/);
  assert.match(deep,/window\.__laolaoToast/);
  assert.match(compact,/window\.__laolaoToast/);
  assert.doesNotMatch(deep,/getElementById\("laolao-deep-think-toast"\)/);
  assert.doesNotMatch(compact,/getElementById\("laolao-context-compact-toast"\)/);
});

test('session rows keep titles and actions but drop permanent relative timestamps',()=>{
  const managed=read('ui/injections/laolao-session-list.js');
  const sidebar=read('ui/injections/laolao-sidebar.js');
  assert.match(managed,/sidebar-recent-session__name/);
  assert.match(managed,/laolao-row-actions/);
  assert.doesNotMatch(managed,/timeLabel\(/);
  assert.doesNotMatch(sidebar,/function relTime\(/);
});

test('installer ships the subtraction stylesheet without replacing the pink theme',async()=>{
  const head = require('./fixtures/shared-ui.cjs').sharedUi({'entries': [], 'assets': []});
  await (await import('./helpers/native-skin-style.mjs')).assertNativeSkinRegistration('laolao-theme.css','laolao-ui-subtraction.css');

});
