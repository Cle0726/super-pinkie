const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const read=file=>fs.readFileSync(path.join(__dirname,'..',file),'utf8');

let phraseBrowser,phrasePage,localizeSamples;
before(async()=>{
  const {launchRealBrowser}=await import('./visual/lib/real-harness.mjs');
  const helpers=await import('./helpers/native-phrases.mjs');
  phraseBrowser=await launchRealBrowser(process.env.PINKIE_IMAGE_UI_ENGINE||'chromium');
  phrasePage=await helpers.openNativePhrases(phraseBrowser);
  localizeSamples=helpers.localizeSamples;
});
after(async()=>{await phrasePage?.close();await phraseBrowser?.close();});

test('connection and fallback chrome use C.le. while stored chat text stays protected',async()=>{
  const input=['网关仪表盘','更新凭据后再次点击 Connect。','Delete message','Open in canvas','Copy as markdown'];
  const expected=['C.le. 本地工作台','填好后再次点击“连接”。','删除消息','在画布中打开','复制为 Markdown'];
  assert.deepEqual(await localizeSamples(phrasePage,input.map(value=>({value,chain:[['span','']]}))),expected);
  assert.deepEqual(await localizeSamples(phrasePage,input.map(value=>({value,chain:[['div','chat-bubble'],['div','chat-text'],['span','']]}))),input);
  assert.deepEqual(await localizeSamples(phrasePage,[
    {value:'You',chain:[['div','chat-group user'],['span','chat-sender-name']]},
    {value:'You',chain:[['div','chat-group user'],['div','chat-bubble'],['div','chat-text']]},
  ]),['你','You']);
  const got=await phrasePage.evaluate(()=>{
    const root=document.createElement('div'); document.body.append(root);
    try {
      root.innerHTML='<input placeholder="OPENCLAW_GATEWAY_TOKEN"><input placeholder="OPENCLAW_GATEWAY_TOKEN（可选）"><input placeholder="OPENCLAW_GATEWAY_TOKEN(可选)"><button aria-label="Ask OpenClaw"></button><button class="shell-chrome-controls__custodian" aria-label="Help"></button><button class="shell-chrome-controls__home" aria-label="Home"></button><button aria-label="Home agent"></button><span role="status">正在启动模型… 5秒</span>';
      window.Pinkie.phrases.localizeAddedSubtree(root);
      return {
        placeholders:[...root.querySelectorAll('input')].map(e=>e.placeholder),
        buttons:[...root.querySelectorAll('button')].map(e=>[e.getAttribute('aria-label'),e.dataset.pinkieAskClekk??null]),
        startup:root.querySelector('span').textContent,marker:root.querySelector('span').dataset.pinkieModelStartup
      };
    }finally{root.remove();}
  });
  assert.deepEqual(got.placeholders,Array(3).fill('C.le. 访问令牌（可选）'));
  assert.deepEqual(got.buttons,[['问问碧琪','true'],['问问碧琪','true'],['Home',null],['Home agent',null]]);
  assert.equal(got.startup,'碧琪正在把新模型请进派对… 5秒');
  assert.equal(got.marker,'true');
  await phrasePage.evaluate(()=>{document.title='OpenClaw Dashboard';});
  await phrasePage.waitForFunction(()=>document.title==='C.le. Dashboard');
  // Retained protected theme still consumes both native projection markers.
  const theme=read('ui/injections/laolao-theme.css');
  assert.match(theme,/data-pinkie-ask-clekk/);
  assert.match(theme,/data-pinkie-model-startup/);
  assert.match(theme,/laolao-avatar\.png/);
  assert.equal(fs.existsSync(path.join(__dirname,'../ui/injections/laolao-phrases.js')),false);
  await (await import('./helpers/native-skin-style.mjs')).assertNativeSkinRegistration('laolao-theme.css');
});

test('every mode has its own readable text palette without replacing the selected artwork',()=>{
  const theme=read('ui/injections/laolao-theme.css');
  const palettes={
    chat:'#713550',
    project:'#2d666b',
    thinking:'#65427f',
    learning:'#4f5688',
    unrestricted:'#7b304e',
  };
  for(const [mode,color] of Object.entries(palettes)){
    const block=theme.match(new RegExp(`html\\[data-laolao-mode="${mode}"\\] \\{([\\s\\S]*?)\\n\\}`))?.[1]||'';
    assert.match(block,new RegExp(`--text: ${color.replace('#','\\#')} !important`));
    assert.match(block,/--text-strong:/);
    assert.match(block,/--chat-text:/);
    assert.match(block,/--laolao-wallpaper-image:/);
  }
  assert.equal(new Set(Object.values(palettes)).size,5);
  assert.match(theme,/\[data-mode="learning"\] \{ --mode-button-ink: #615b9a; \}/);
});

test('model picker preserves native session actions and reasoning controls',async()=>{
  const css=read('ui/injections/laolao-theme.css');
  const picker=css.slice(css.indexOf('/* 碧琪模型匣：'));
  assert.match(picker,/\.chat-controls__model > \.chat-controls__inline-select-menu--combined/);
  assert.match(picker,/content: "碧琪  ·  选择模型"/);
  assert.match(picker,/\.chat-controls__inline-select-trigger::before \{\s*content: none/);
  assert.match(picker,/background: linear-gradient\(135deg, rgba\(251, 250, 255, \.67\)/);
  assert.match(picker,/@keyframes pinkie-picker-flow/);
  assert.match(picker,/\.chat-controls__inline-select-check\[hidden\] \{ display: none !important; \}/);
  assert.match(picker,/\.chat-controls__provider-list \{/);
  assert.match(picker,/\.chat-controls__provider-models \{/);
  assert.match(picker,/\.chat-controls__reasoning-range::-webkit-slider-thumb/);
  assert.match(picker,/\.chat-controls__picker-actions/);
  assert.match(picker,/not\(:has\(\.chat-controls__reasoning-options--speed button:not\(:disabled\)\)\)/);
  assert.match(picker,/@media \(prefers-reduced-motion: reduce\)/);
  await (await import('./helpers/native-skin-style.mjs')).assertNativeSkinRegistration('laolao-theme.css');
  assert.match(picker,/not\(\[data-pinkie-models-open="1"\]\) \.chat-controls__model-browser \{ display: none !important; \}/);
  assert.match(picker,/\[data-pinkie-level="4"\] \.chat-controls__reasoning-slider::before/);
  const behavior=read('ui/injections/laolao-model-picker.js');
  assert.match(behavior,/details\.dataset\.pinkieModelsOpen = "0"/);
  assert.match(behavior,/Number\(range\.value\) >= Number\(range\.max\)/);
  assert.match(behavior,/watcher(?:\.observe|\?\.watch)\(details, \{childList: true,(?: subtree: true,)? characterData: true, attributes: true, attributeFilter: \["hidden", "aria-selected", "disabled"\]\}\)/);
  assert.match(read('ui/injections/laolao-head.fragment.html'),/laolao-model-picker\.js\?v=@hash/);
});

test('the mode header keeps its controls readable and uses one clear split-window icon',async()=>{
  const {nativeClassicShellCss}=await import('./helpers/native-classic-shell-css.mjs');
  const classic=await nativeClassicShellCss();
  const theme=read('ui/injections/laolao-theme.css');
  const mode=read('ui/injections/laolao-mode-switcher.js');
  assert.match(classic,/\.sidebar-brand__identity\{[^}]*display:flex;[^}]*min-width:0[;}]/);
  assert.match(classic,/\.sidebar-brand__identity>\.laolao-mode-switcher\{[^}]*flex:1 1 126px[;}]/);
  assert.match(classic,/\.laolao-mode-button__label\{[^}]*min-width:max-content;[^}]*text-overflow:clip[;}]/);
  assert.match(classic,/\.sidebar-brand__actions>openclaw-tooltip:has\(\.sidebar-search\),[^{]*\{[^}]*display:none[;}]/);
  assert.match(theme,/\.laolao-mode-dock-trigger \{[\s\S]*width: 32px;[\s\S]*flex: 0 0 32px;/);
  assert.match(mode,/rect x="3\.5" y="4\.5" width="17" height="15"/);
  assert.match(mode,/path d="M12 4\.5v15"/);
  assert.doesNotMatch(mode,/rect x="4" y="5" width="10" height="12"/);
});

test('the sidebar footer keeps primary controls visible and groups secondary tools',async()=>{
  const {nativeClassicShellCss}=await import('./helpers/native-classic-shell-css.mjs');
  const classic=await nativeClassicShellCss();
  const shell=read('ui/injections/laolao-classic-shell.js');
  assert.match(shell,/const footerSecondaryActions = \[/);
  for(const key of ['fullscreen','theme','pair','memory','docs','update']){
    assert.match(shell,new RegExp(`key: "${key}"`));
  }
  assert.match(shell,/aria-label", "更多工具"/);
  assert.match(shell,/original\.click\(\)/);
  assert.match(classic,/\[data-laolao-footer-secondary="1"\][^{]*\{[^}]*display:none[;}]/);
  assert.match(classic,/\.laolao-footer-overflow\{[^}]*width:190px[;}]/);
  assert.match(classic,/\.laolao-footer-more[^{}]*\{[^}]*width:32px[;}]/);
  await (await import('./helpers/native-classic-shell-css.mjs')).checkClassicControls();
});

test('empty chat keeps only the avatar and name with a bounded particle entrance',()=>{
  const theme=read('ui/injections/laolao-theme.css');
  const mode=read('ui/injections/laolao-mode-switcher.js');
  assert.match(theme,/agent-chat__welcome-glow[\s\S]*agent-chat__badges[\s\S]*agent-chat__hint[\s\S]*agent-chat__suggestions[\s\S]*display: none !important/);
  assert.match(theme,/@keyframes laolao-welcome-particle-gather/);
  assert.match(theme,/prefers-reduced-motion[\s\S]*laolao-welcome-particles[\s\S]*display: none !important/);
  assert.match(mode,/const WELCOME_PARTICLES = \[/);
  assert.match(mode,/data-laolao-minimal-welcome/);
  assert.match(mode,/aria-hidden/);
  assert.match(mode,/laolao:splash-cleared[\s\S]*syncMinimalWelcome\(modeById\(activeMode\(\)\), true\)/);
  assert.match(read('ui/injections/laolao-splash.js'),/splash\.remove\(\)[\s\S]*laolao:splash-cleared/);
  assert.doesNotMatch(mode,/createElement\(["']canvas["']\)|WebGL|setInterval\(/);
});
