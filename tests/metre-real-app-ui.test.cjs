const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = name => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');

const css = read('ui/injections/laolao-metre-skin.css');
const tray = read('ui/injections/laolao-composer-tray.js');
const companion = read('ui/injections/laolao-companion.js');
const run = read('ui/injections/laolao-run-status.js');

test('Metre owns expanded and collapsed sidebar icon geometry and neutral thinking cards', () => {
  const section = css.slice(css.indexOf('真机回归修复（11-16）'));
  assert.match(section, /aside\.sidebar\.sidebar--collapsed :is\(\.sidebar-brand__collapse, \.sidebar-collapse\)/);
  assert.match(section, /\.sidebar-brand__icon\)/);
  assert.match(section, /\.pinkie-thinking__label/);
  assert.match(section, /\.pinkie-thinking__text/);
  assert.match(section, /--pt-label: var\(--metre-muted\)/);
  assert.match(section, /#pk-run :is\(\.pk-run__dot, \.pk-metre-cat--dot\).*display: none/);
  assert.doesNotMatch(section, /pinkie-thinking__label[\s\S]{0,200}#e18bad/);
});

test('Metre sidebar head uses the real native DOM hooks: dock trigger, toggle and temp entry', () => {
  const fix = css.slice(css.indexOf('真机核对（11-16 下午）'));
  assert.ok(fix.length > 100, 'real-app sidebar fix section exists');
  // Glass dock trigger exists only inside the native shell; Metre flattens it and moves it off the search button.
  assert.match(fix, /aside\.sidebar \.laolao-mode-dock-trigger \{\n  all: unset !important;/);
  assert.match(fix, /aside\.sidebar:not\(\.sidebar--collapsed\) \.laolao-mode-dock-trigger \{[^}]*position: absolute !important;[^}]*right: 20px !important;/);
  // Collapse toggle shares .sidebar-brand__icon with search; it must get the panel glyph, not the plus.
  assert.match(fix, /\.sidebar-brand__icon\[data-pinkie-sidebar-toggle\] \{\n  --metre-glyph: url\([^)]*M14 9l-3 3 3 3/);
  assert.match(fix, /\[data-pinkie-sidebar-peek="1"\] aside\.sidebar \.sidebar-brand__icon\[data-pinkie-sidebar-toggle\],\n[^{]*sidebar--collapsed \.sidebar-brand__icon\[data-pinkie-sidebar-toggle\] \{\n  --metre-glyph: url\([^)]*M11 9l3 3-3 3/);
  // Temp entry: a 'none' glyph turns the mask off and paints a solid square.
  assert.match(fix, /\.pinkie-temp-entry \{ --metre-glyph: var\(--metre-ic-temp\); \}/);
  // Peek card and narrow drawer sit above the run strip.
  assert.match(fix, /\[data-pinkie-sidebar-peek="1"\] \.pk-run,\n[^{]*:has\(\.shell--nav-drawer-open\) \.pk-run \{ z-index: 0 !important; \}/);
});

test('Metre has no Pinkie ask card, answer prefix or selection action', {timeout:120000}, async t => {
  const {openNativeAsk}=await import('./helpers/native-ask-fixture.mjs');
  const h=await openNativeAsk({mode:'metre'});t.after(()=>h.close());
  const {page}=h;
  await h.sendEvent({id:'metre-ui',question:'选一个？',options:[{label:'甲'},{label:'乙'}]});
  const card=page.locator('.laolao-ask');
  await card.waitFor();
  assert.equal(await card.locator('.laolao-ask__who').textContent(),'需要你的选择');
  assert.equal(await card.locator('.laolao-ask__face').count(),0);
  assert.equal(await card.getAttribute('aria-label'),'需要你的选择');
  await card.getByRole('button',{name:/甲/}).click();
  await page.waitForFunction(()=>window.__fake.log.some(x=>x.kind==='normal-send'));
  assert.deepEqual(await page.evaluate(()=>window.__fake.log.filter(x=>x.kind==='normal-send').map(x=>x.message)),['【回答提问】选一个？\n我的选择：甲']);
  assert.match(companion, /data-laolao-mode"\) !== "metre"[\s\S]{0,120}!desk/);
  assert.match(css, /\.pinkie-buddy-ask \{ display: none !important; \}/);
  assert.deepEqual(h.pageErrors,[]);assert.deepEqual(h.failedRequests,[]);
});

test('ask card and tray use visual viewport bounds instead of forced offscreen sizes', {timeout:120000}, async t => {
  const {openNativeAsk}=await import('./helpers/native-ask-fixture.mjs');
  const h=await openNativeAsk();t.after(()=>h.close());
  const {page}=h;
  await h.sendEvent({id:'bounds',question:'选一个？',multiSelect:true,options:[{label:'甲'},{label:'乙'},{label:'丙'},{label:'丁'}]});
  const card=page.locator('.laolao-ask');await card.waitFor();
  // Both short viewport geometries: require the actual maximum to equal the
  // chosen side of the composer, not just a viewport-size cap.
  for(const height of [480,300]){
    await page.setViewportSize({width:820,height});
    await page.waitForFunction(()=>{
      const n=document.querySelector('.laolao-ask'),a=document.querySelector('.agent-chat__input');
      if(!n||!a)return false;
      const v=visualViewport,r=n.getBoundingClientRect(),ar=a.getBoundingClientRect();
      const available=n.dataset.side==='down'?Math.max(0,v.offsetTop+v.height-ar.bottom-22):Math.max(0,ar.top-v.offsetTop-22);
      return r.x>=v.offsetLeft+11&&r.right<=v.offsetLeft+v.width-11&&r.y>=v.offsetTop+11&&r.bottom<=v.offsetTop+v.height-11&&Math.abs(parseFloat(n.style.maxHeight)-Math.floor(available))<=1;
    },null,{timeout:5000});
  }
  assert.match(tray, /window\.visualViewport/);
  assert.match(tray, /const above = Math\.max\(0,/);
  assert.match(tray, /const below = Math\.max\(0,/);
  assert.match(tray, /const available = Math\.max\(0,/);
  assert.match(tray, /menu\.style\.maxHeight = Math\.floor\(available\) \+ 'px'/);
  assert.doesNotMatch(tray, /Math\.max\(160, Math\.round/);
  assert.deepEqual(h.pageErrors,[]);assert.deepEqual(h.failedRequests,[]);
});

test('chat clearance follows the real composer and run status height', () => {
  assert.match(run, /--metre-run-space/);
  assert.match(run, /window\.innerHeight - rect\.top \+ \(bar\.hidden \? 28 : 78\)/);
  assert.match(css, /padding-bottom: calc\(var\(--metre-run-space, 190px\) \+ 40px\)/, 'W13: leave room for the floating crew pill above the composer');
  assert.match(css, /@media \(max-width: 720px\)/);
  assert.match(css, /@media \(max-height: 640px\)/);
});

// K5-5: patch/apply-chat-timeline.mjs and ui/runtime/ migrated into cle-core source.

// 11-16 夜（用户截图）：碧琪素材没改干净、思考滑块太简陋、按键涂层不对、悬停重复介绍、总控台要有自己的话
test('Metre third real-app pass: no pink dialog / toast / tooltip, flat mode card, tempo slider, no repeat tooltips, the console speaks in score terms', async t => {
  const fs = require('node:fs');
  const path = require('node:path');
  const ROOT = path.resolve(__dirname, '..');
  const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
  const css = read('ui/injections/laolao-metre-skin.css');
  const M = 'html[data-laolao-mode="metre"]:not(#_m1):not(#_m2):not(#_m3):not(#_m4)';
  for (const sel of ['.laolao-modal {', '.laolao-modal__btn--danger', '.laolao-toast {', '.pinkie-sidebar-tooltip {']) assert.ok(css.includes(`${M} ${sel}`), sel);
  assert.match(css, /\.laolao-mode-button--plain:is\(:hover, :focus-visible, :active, \[aria-expanded="true"\]\) \{\n  box-shadow: none !important; transform: none !important;/, '模式黑卡不再有钴蓝硬投影');
  assert.match(css, /\.pinkie-reasoning-current\[data-metre-tempo\]::before \{ content: attr\(data-metre-tempo\)/, '思考强度显示速度记号');
  assert.match(css, /reasoning-range::-webkit-slider-thumb[\s\S]{0,400}M4 0h6v2h1v3h1v4h1v5H1V9h1V5h1V2h1z/, '滑块是节拍器的梯形摆锤');
  assert.match(css, /-webkit-mask: none !important; mask: none !important;/, '去掉碧琪的菱形遮罩');
  const {metrePage}=await import('./helpers/metre-page.mjs');
  const page=await metrePage(t,()=>window.__pinkieMetreSkin?.native===true);
  assert.deepEqual(await page.evaluate(()=>['high','adaptive'].map(level=>window.__pinkieMetreSkin.tempoOf(level))),[{level:'high',name:'Andante',bpm:88},{level:'adaptive',name:'Rubato',bpm:0}]);
  const titleProbe=await page.evaluate(()=>{
    const b=document.createElement('button');b.textContent='内容';b.title='内容';document.body.append(b);
    b.dispatchEvent(new PointerEvent('pointerover',{bubbles:true}));
    const hidden=b.getAttribute('title');
    b.dispatchEvent(new PointerEvent('pointerout',{bubbles:true,relatedTarget:document.body}));
    const restored=b.getAttribute('title');b.remove();return {hidden,restored};
  });
  assert.deepEqual(titleProbe,{hidden:null,restored:'内容'},'写着字的按钮悬停不弹 title；离开还原');
  const clippedCanvas=await page.evaluate(()=>{
    const b=document.createElement('button');b.textContent='内容';const canvas=document.createElement('canvas');canvas.style.cssText='width:20px;overflow-x:hidden';
    Object.defineProperties(canvas,{clientWidth:{value:20},scrollWidth:{value:100}});
    b.append(canvas);document.body.append(b);const clipped=window.__pinkieMetreShowsText(b);
    canvas.style.overflowX='visible';const visible=window.__pinkieMetreShowsText(b);b.remove();return {clipped,visible};
  });
  assert.deepEqual(clippedCanvas,{clipped:false,visible:true},'clipped canvas descendant prevents suppressing title');
  assert.match(read('ui/injections/laolao-sidebar.js'), /data-laolao-mode'\)==='metre'&&\(window\.__pinkieMetreShowsText/, '侧栏提示同样判断');
  const {metreBoardSources}=await import('./helpers/native-metre-board.mjs');
  const {host:board}=await metreBoardSources();
  for (const word of ['总控台', '暂停派发', '全部停下', '派发中']) assert.ok(!board.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '').includes(word), `总谱里不再出现「${word}」`);
  for (const word of ['总谱', '暂停分谱', '全体收住', '声部']) assert.ok(board.includes(word), word);
  assert.ok(!board.includes('在奏 · 等你 · 已收'), '总览不再渲染解释文字');
  const nav=/`pinkie-sidebar-entry pk-metre-nav pk-metre-nav--board`,`<span>总谱<\/span>`[\s\S]{0,240}\.append\(/.exec(board);
  assert.ok(nav,'native board sidebar entry');
  assert.doesNotMatch(nav[0],/\.title\s*=|setAttribute\(`title`/,'侧栏入口不再挂一段介绍');
  // 模型不挂 AI 品牌标：模型键、列表行一律是 Metre 的像素 M；品牌筛选写字
  assert.match(css, /summary\.chat-controls__inline-select-trigger::before,[\s\S]{0,600}background: var\(--metre-mode-mark\)/);
  assert.match(css, /\.pinkie-model-filter::before \{ display: none !important;/);
});
