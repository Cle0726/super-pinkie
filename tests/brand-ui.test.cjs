const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const read=file=>fs.readFileSync(path.join(__dirname,'..',file),'utf8');

test('connection and fallback chrome use C.le. while stored chat text stays protected',async()=>{
  const {translateCases,withNativePhrases,closePhrases}=await import('./helpers/native-phrases-real.mjs');
  try{
    const rows=[
      ['网关仪表盘','C.le. 本地工作台','<span></span>'],
      ['更新凭据后再次点击 Connect。','填好后再次点击“连接”。','<span></span>'],
      ['Delete message','删除消息','<span></span>'],
      ['Open in canvas','在画布中打开','<span></span>'],
      ['Copy as markdown','复制为 Markdown','<span></span>'],
      ['You','你','<div class="chat-group user"><span class="chat-sender-name"></span></div>'],
      ['You','You','<div class="chat-group user"><div class="chat-text"></div></div>'],
      ['Delete message','Delete message','<div class="chat-text"></div>'],
      ['正在启动模型… 42秒','碧琪正在把新模型请进派对… 42秒','<span></span>'],
    ];
    const localized=await translateCases(rows.map(([value,,html])=>({value,html})));
    assert.deepEqual(localized.map(r=>r.text),rows.map(r=>r[1]));
    assert.equal(localized[8].attrs['data-pinkie-model-startup'],'true');
    const state=await withNativePhrases(async page=>{
      await page.evaluate(()=>{
        const app=document.querySelector('openclaw-app'),root=document.createElement('div');root.id='phrase-brand-probe';
        root.innerHTML='<input placeholder="OPENCLAW_GATEWAY_TOKEN"><input placeholder="OPENCLAW_GATEWAY_TOKEN(可选)"><button class="shell-chrome-controls__custodian" title="Ask OpenClaw"></button><button class="shell-chrome-controls__home" title="Ask OpenClaw" aria-label="Home 智能体"></button>';
        app.append(root);
        const title=document.createElement('title');title.textContent='OpenClaw';document.querySelector('title').replaceWith(title);
      });
      await page.waitForFunction(()=>document.title==='C.le.'&&document.querySelector('#phrase-brand-probe button')?.dataset.pinkieAskClekk==='true');
      return page.evaluate(()=>{const root=document.querySelector('#phrase-brand-probe'),inputs=[...root.querySelectorAll('input')],buttons=[...root.querySelectorAll('button')];const result={placeholders:inputs.map(i=>i.placeholder),ask:buttons[0].getAttribute('aria-label'),home:buttons[1].dataset.pinkieAskClekk||null,title:document.title,watch:document.head.dataset.pinkieBrandTitleWatch};root.remove();return result});
    });
    assert.deepEqual(state,{placeholders:['C.le. 访问令牌（可选）','C.le. 访问令牌（可选）'],ask:'问问碧琪',home:null,title:'C.le.',watch:'1'});
  }finally{await closePhrases();}
  const theme=read('ui/injections/laolao-theme.css');
  for(const pattern of [/data-pinkie-ask-clekk/,/data-pinkie-model-startup/,/laolao-avatar\.png/]) assert.match(theme,pattern);
  require('./fixtures/shared-ui.cjs').sharedUi();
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

test('the mode header keeps its controls readable and uses one clear split-window icon',()=>{
  const classic=read('ui/injections/laolao-classic-shell.css');
  const theme=read('ui/injections/laolao-theme.css');
  const mode=read('ui/injections/laolao-mode-switcher.js');
  assert.match(classic,/\.sidebar-brand__identity \{[\s\S]*display: flex !important;[\s\S]*min-width: 0;/);
  assert.match(classic,/\.sidebar-brand__identity > \.laolao-mode-switcher \{[\s\S]*flex: 1 1 126px;/);
  assert.match(classic,/\.laolao-mode-button__label \{[\s\S]*min-width: max-content;[\s\S]*text-overflow: clip;/);
  assert.match(classic,/\.sidebar-brand__actions > openclaw-tooltip:has\(\.sidebar-search\),[\s\S]*display: none !important;/);
  assert.match(theme,/\.laolao-mode-dock-trigger \{[\s\S]*width: 32px;[\s\S]*flex: 0 0 32px;/);
  assert.match(mode,/rect x="3\.5" y="4\.5" width="17" height="15"/);
  assert.match(mode,/path d="M12 4\.5v15"/);
  assert.doesNotMatch(mode,/rect x="4" y="5" width="10" height="12"/);
});

test('the sidebar footer keeps primary controls visible and groups secondary tools',()=>{
  const classic=read('ui/injections/laolao-classic-shell.css');
  const shell=read('ui/injections/laolao-classic-shell.js');
  assert.match(shell,/const footerSecondaryActions = \[/);
  for(const key of ['fullscreen','theme','pair','memory','docs','update']){
    assert.match(shell,new RegExp(`key: "${key}"`));
  }
  assert.match(shell,/aria-label", "更多工具"/);
  assert.match(shell,/original\.click\(\)/);
  assert.match(classic,/\[data-laolao-footer-secondary="1"\][\s\S]*display: none !important/);
  assert.match(classic,/\.laolao-footer-overflow \{[\s\S]*width: 190px/);
  assert.match(classic,/\.laolao-footer-more \{[\s\S]*width: 32px !important/);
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
