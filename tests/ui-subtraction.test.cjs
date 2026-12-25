const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const read=name=>fs.readFileSync(path.join(__dirname,'..',name),'utf8');

test('UI subtraction keeps features while compacting sidebar and composer', async () => {
  const {nativeSubtractionRules,selectorParts,selectorKey,exactRules}=await import('./helpers/native-subtraction-css.mjs');
  const rules=await nativeSubtractionRules();
  const grids=rules.filter(rule => rule.selector.includes('.shell.shell--chat') && /^238px minmax\(0(?:px)?, 1fr\)$/.test(rule.decl['grid-template-columns']||''));
  assert.ok(grids.length,'238px expanded grid');
  const collapsed=rules.filter(rule => rule.selector.includes('.shell.shell--chat.shell--nav-collapsed') && /var\(--shell-nav-rail-width,\s*78px\) minmax\(0(?:px)?,\s*1fr\)/.test(rule.decl['grid-template-columns']||''));
  assert.ok(collapsed.length,'78px collapsed grid');
  for(const rule of collapsed) {
    assert.ok(selectorParts(rule.selector).some(part=>selectorKey(part).includes(':has(.sidebar.sidebar--collapsed) .shell.shell--chat')));
    for(const part of selectorParts(rule.selector)) for(const mode of ['workspace-split','workspace-dock','browser-workspace'])
      assert.ok(selectorKey(part).includes(':not([data-laolao-'+mode+'=1])'),part+' must exclude '+mode);
  }
  await exactRules('#laolao-session-manager .sidebar-recent-session');
  await exactRules('#laolao-session-manager .session-row-trail','display','none');
  await exactRules('.agent-chat__composer-actions','display','flex');
  assert.ok(!rules.some(rule=>selectorParts(rule.selector).some(part=>selectorKey(part)==='.agent-chat__composer-actions') && rule.decl.display==='none'));
});

test('decorative percentages are hidden but native progress implementation remains installed', {timeout:180000}, async()=>{
  const {exactRules}=await import('./helpers/native-subtraction-css.mjs');
  await exactRules('.laolao-splash__percentage','display','none');
  await exactRules('.laolao-mode-transition__percentage','display','none');
  const {withNativeProgress}=await import('./helpers/native-progress-check.mjs');
  await withNativeProgress(async({page})=>{
    const result=await page.evaluate(()=>window.Pinkie.enginesSync.publicProgress.migratePublicProgressSettings({chatShowThinking:false,chatShowToolCalls:false,chatPersistCommentary:false},null));
    assert.equal(result.settings.chatShowToolCalls,true);
  }, {engine:process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium'});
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
