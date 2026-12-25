const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const root=path.join(__dirname,'..');
const read=name=>fs.readFileSync(path.join(root,name),'utf8');

test('native WKWebView has an explicit clear under-page and early native marker',()=>{
  const source=read('desktop/macos/pinkie/Sources/Launcher.swift');
  assert.match(source,/data-pinkie-native-glass/);
  assert.match(source,/injectionTime: \.atDocumentStart/);
  assert.match(source,/webView\.underPageBackgroundColor = \.clear/);
  assert.match(source,/webView\.setValue\(false, forKey: "drawsBackground"\)/);
});

test('native glass keeps density fixed while preserving movement',()=>{
  const css=read('ui/injections/laolao-theme.css');
  assert.match(css,/data-pinkie-native-glass/);
  assert.match(css,/@keyframes laolao-native-wallpaper-enter[\s\S]*0% \{ opacity: 0\.52; transform: scale\(1\.012\)/);
  assert.match(css,/@keyframes laolao-native-glass-enter[\s\S]*0% \{ opacity: 1; transform: translateY\(9px\)/);
  assert.match(css,/data-pinkie-native-glass="1"\] \.card\.chat[\s\S]*animation: none !important/);
  assert.match(css,/@keyframes laolao-avatar-enter/);
  assert.match(css,/animation: laolao-mode-sweep/);
});

test('native composer uses a stable surface instead of a live backdrop blur',()=>{
  const css=read('ui/injections/laolao-theme.css');
  const block=css.match(/WKWebView to sample and blur[\s\S]*?html\[data-pinkie-native-glass="1"\] \.agent-chat__input \{([\s\S]*?)\n\}/)?.[1]||'';
  assert.match(css,/html\[data-pinkie-native-glass="1"\] :is\(\.agent-chat__composer-shell, \.agent-chat__input\)[\s\S]*?backdrop-filter: none !important/);
  assert.match(css,/html\[data-pinkie-native-glass="1"\] :is\(\.agent-chat__composer-shell, \.agent-chat__input\)[\s\S]*?animation: none !important/);
  assert.match(block,/background: rgba\(255, 250, 253, 0\.88\) !important/);
});

test('live UI updates avoid redundant root styles and forced synchronous layout',async()=>{
  const mode=read('ui/injections/laolao-mode-switcher.js');
  assert.match(mode,/if \(previousMode !== mode\.id\) \{[\s\S]*?document\.documentElement\.setAttribute\("data-laolao-mode", mode\.id\);/);
  await (await import('./helpers/native-usage-check.mjs')).checkNativeUsageLiveUpdates();
});

test('installer cache-busts the native glass assets',async()=>{
  const head = require('./fixtures/shared-ui.cjs').sharedUi({'entries': ['laolao-sidebar.css', 'laolao-sidebar.js', 'laolao-session-list.js', 'laolao-deep-think.js', 'laolao-web-gpt-collab.js', 'laolao-splash.js', 'laolao-mode-switcher.js', 'laolao-classic-shell.js'], 'assets': []});
  await (await import('./helpers/native-memory-fixture.mjs')).assertNativeMemoryRegistration(head);
  assert.doesNotMatch(head, /laolao-splash\.css/);
  assert.doesNotMatch(head, /laolao-usage-stats\.js/, 'usage capsule now comes from compiled Core');
  await (await import('./helpers/native-skin-style.mjs')).assertNativeSkinRegistration('laolao-theme.css');
  assert.doesNotMatch(head, /laolao-classic-shell\.css\?/);
  await (await import('./helpers/native-classic-shell-css.mjs')).nativeClassicShellCss();
  const installer=read('installer/macos/apply-theme.sh');
  assert.match(installer,/trap reseal_app_on_exit EXIT/);
  assert.match(installer,/codesign --force --deep --sign -/);
  assert.match(installer,/Computer Use v2 patch skipped/);
});

test('installer replaces stale side layout script with a single real native entry', {timeout:120000}, async () => {
  const {checkNativeSideLayoutUpgrade}=await import('./helpers/native-side-layout-check.mjs');
  await checkNativeSideLayoutUpgrade();
});

test('assistant replies get a subtle readable surface without slowing streams',()=>{
  const css=read('ui/injections/laolao-theme.css');
  const bubbleBlock=css.match(/chat-group\.assistant:not\(\.chat-group--forwarded\)[\s\S]*?\{([\s\S]*?)\}/)?.[1]||'';
  assert.match(bubbleBlock,/linear-gradient\(135deg, rgba\(255, 253, 254, 0\.72\), rgba\(255, 247, 251, 0\.50\)\)/);
  assert.match(css,/chat-bubble:not\(\.chat-bubble--tool-shell\):not\(\.chat-reading-indicator\)/);
  assert.doesNotMatch(bubbleBlock,/backdrop-filter/);
  assert.match(css,/chat-group :is\(\.chat-bubble, \.chat-group-content\)[\s\S]*text-shadow:/);
  assert.match(css,/chat-group\.user \.chat-bubble:not\(\.chat-bubble--tool-shell\)[\s\S]*linear-gradient/);
});

test('chat layout keeps both rails out of the message column',async()=>{
  const css = await (await import('./helpers/native-side-layout-css.mjs')).nativeSideLayoutCss();
  const rule = selector => {
    const found=css.match(new RegExp(selector+'\\{([^}]*)\\}'));
    assert.ok(found,selector);
    return found[1];
  };
  const work=rule('body \\.chat-workbench'), rail=rule('body \\.chat-workbench>\\.chat-workspace-rail');
  assert.match(work,/grid-template-columns:minmax\(0,1fr\) var\(--laolao-window-rail-reserve\)/);
  assert.match(rail,/position:relative/); assert.match(rail,/grid-column:2(?:;|$)/);
  assert.match(css,/@media\(max-width:1120px\)\{[^}]+display:grid[^}]*\}[^}]+display:flex/);
  const expanded=rule('body \\.chat-workbench>\\.chat-workspace-rail:not\\(\\.chat-workspace-rail--collapsed\\)');
  for(const pattern of [/position:absolute/,/grid-column:1\s*\/\s*-1/,/contain:layout paint style/,/backdrop-filter:none/]) assert.match(expanded,pattern);
  assert.doesNotMatch(expanded,/blur\(/);
  const collapsed=rule('body \\.chat-workbench>\\.chat-workspace-rail\\.chat-workspace-rail--collapsed');
  for(const pattern of [/align-self:center/,/height:auto/,/max-height:calc\(100% - 24px\)/]) assert.match(collapsed,pattern);
  assert.match(css,/chat-workspace-rail--collapsed>:is\(#pinkie-roundtable-entry,#pinkie-party-entry[^)]*\)\{[^}]*min-height:58px;[^}]*margin:2px auto/);
  assert.match(css,/not\(\.chat-workspace-rail--collapsed\)>:is\(#pinkie-roundtable-entry,#pinkie-party-entry[^)]*\)\{display:none/);
  assert.doesNotMatch(css,/:has\(/);
  assert.match(css,/chat-bubble :is\(p,li,blockquote,a\)\{[^}]*overflow-wrap:anywhere/);
  assert.doesNotMatch(css,/padding-right:\s*var\(--laolao-window-rail-reserve\)/);
});
