import {bootNativeMetreEngine,metreEngineCss} from './helpers/native-metre-engine.mjs';
// 11-24 ui2：main 上已有的 Metre 界面缺陷（队列-1124.md「协调者 08:35」1、2、4–7 条）的复发测试。
// 第 3 条「在奏 undefined」由 #67 在改，这里不测。第 2 条（1024 菜单标题和正文压字）实测是不透明菜单盖在正文上、走查误报，
// 和第 1 条同一处修法（菜单不再压到输入框上方以外的正文区以下），一起由第一组用例守住。
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {launchRealBrowser} from './visual/lib/real-harness.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const inj = (name) => fs.readFileSync(path.join(root, 'ui', 'injections', name), 'utf8');
const between = (text, from, to) => {
  const a = text.indexOf(from); assert.ok(a >= 0, `找不到「${from}」`);
  const b = text.indexOf(to, a); assert.ok(b > a, `找不到「${to}」`);
  return text.slice(a, b);
};

// ---- 缺陷 1 / 2：引擎菜单不压住输入框；放不下就限高、菜单里滚动 ----
for(const [label,vw,vh,chipTop,inputTop,content] of [
  ['1024x768',1024,768,703,648,595],['1440x900',1440,900,835,780,595],
  ['820x720',820,720,655,600,595],['矮窗 820x560',820,560,495,440,595],
]){
  test(`引擎菜单 ${label}：下沿不越过输入框上沿，放不下时限高可滚动，不出窗口`,{timeout:45000},async()=>{
    const css=await metreEngineCss();const browser=await launchRealBrowser(process.env.PINKIE_IMAGE_UI_ENGINE||'chromium');
    try {
      const page=await browser.newPage({viewport:{width:vw,height:vh},reducedMotion:'reduce'});
      const origin='http://native-engine-position.invalid';
      await page.route(origin+'/**',r=>r.fulfill({contentType:'text/html; charset=utf-8',body:`<!doctype html><html data-laolao-mode="metre"><style>${css}</style><body><div class="chat-main"><div class="agent-chat__input" style="position:fixed;top:${inputTop}px;left:140px;width:100%;height:120px"><div class="agent-chat__composer-controls" style="position:absolute;top:${chipTop-inputTop}px"><div class="pinkie-chip pinkie-baton"></div></div></div></div></body></html>`}));
      await page.goto(origin+'/chat?session=agent%3Ametre%3Aposition');
      await page.evaluate(()=>{window.__laolaoSidebar={gwRequest:async(method)=>method==='pinkie.engines.session'?{pref:{engine:'metre'}}:{enabled:true,running:true,engines:Array.from({length:16},(_,i)=>({id:'engine'+i,name:'Engine '+i,state:'ready',models:[{slug:'demo',name:'demo'}]})),levels:[]}}});
      await bootNativeMetreEngine(page);await page.locator('.agent-chat__composer-controls > .pk-eng-chip').click();
      await page.locator('.pk-eng-menu__item').first().waitFor();
      await page.locator('.pk-eng-menu').evaluate(async node=>{await Promise.all(node.getAnimations({subtree:true}).filter(a=>Number.isFinite(a.effect?.getComputedTiming().endTime)).map(a=>a.finished.catch(()=>{})))});
      const got=await page.locator('.pk-eng-menu').evaluate(node=>{const rect=node.getBoundingClientRect(),body=node.querySelector('.pk-eng-menu__body');return {top:rect.top,bottom:rect.bottom,maxHeight:parseFloat(node.style.maxHeight),overflow:body.scrollHeight-body.clientHeight}});
      assert.ok(got.top>=12,`菜单顶 ${got.top} 出了窗口`);
      assert.ok(got.bottom<=inputTop-8,`菜单底 ${got.bottom} 压住输入框 ${inputTop}`);
      if(content>inputTop-20){assert.ok(got.maxHeight<=inputTop-20,'menu has limit');assert.ok(got.overflow>0,'list actually scrolls')}
    }finally{await browser.close()}
  });
}

// ---- 缺陷 4：总谱两列时「排练记录」「调音」各占一整行；一列时复位 ----
test('总谱：两列（按总谱自己的宽度）时 runtime / raw 卡跨两列，一列时复位，不留隐形第二列', async () => {
  const {metreBoardCss}=await import('./helpers/native-metre-board.mjs');
  const css=await metreBoardCss();
  const body=at=>{
    const index=css.indexOf(at);
    assert.ok(index>=0,at);
    const start=css.indexOf('{',index);
    let depth=1,end=start+1;
    while(end<css.length&&depth){if(css[end]==='{')depth++;if(css[end]==='}')depth--;end++;}
    assert.equal(depth,0,at);
    return css.slice(start+1,end-1);
  };
  const two=body('@container metre-board (max-width: 1100px)');
  assert.match(two,/\[data-metre-slot=["']?runtime["']?\],\s*\[data-metre-slot=["']?raw["']?\]\)\s*\{\s*grid-column:\s*span 2[;}]/);
  const one=body('@container metre-board (max-width: 720px)');
  assert.match(one,/\[data-metre-slot=["']?runtime["']?\],\s*\[data-metre-slot=["']?raw["']?\]\)\s*\{\s*grid-column:\s*auto[;}]/,'一列时不复位，span 2 会撑出 0px 的隐形第二列');
  for(const match of css.matchAll(/@media\s*\(max-width:\s*1100px\)\s*\{/g))assert.doesNotMatch(body(match[0]),/data-metre-slot/,'跨列规则要跟着总谱自己的宽度（容器查询），不能跟窗口宽度');
});

test('设置页（Metre）：「助手身份」卡按自己内容高，不被旁边的卡撑成大框', () => {
  assert.match(inj('laolao-metre-skin.css'), /html\[data-laolao-mode="metre"\][^{]*\.qs-identity-grid \{ align-items: start; \}/);
});

// ---- 缺陷 5：原生设置页的英文链接键在 Metre 里换成中文 ----
test('Metre 措辞：Configure / Manage / Browse / Connect → 换成中文，保留两边空白；别的英文不动', async t => {
  const {metrePage}=await import('./helpers/metre-page.mjs');
  const page=await metrePage(t,()=>window.__pinkieMetreSkin?.native===true);
  const inputs=['Configure →','\n   Manage →\n  ','Browse →','Connect →','Configure the gateway','Connect'];
  assert.deepEqual(await page.evaluate(inputs=>inputs.map(s=>window.__pinkieMetreWords.word(s)),inputs),['设置 →','\n   管理 →\n  ','浏览 →','连接 →','Configure the gateway','Connect']);
});
// 真浏览器：先装脚本、后出设置页根节点（等同直接打开 /settings/general 或在设置页刷新），英文链接也要换掉；离开 Metre 换回。
const engine = process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium';
const launch = () => launchRealBrowser(engine);
test(`Metre 措辞（真浏览器）：设置页根节点晚于脚本出现时，Configure → 也换成中文 (${engine})`, {timeout: 30_000}, async () => {
  const browser = await launch();
  try {
    const tab = await browser.newPage();
    await tab.route('http://127.0.0.1:30117/**', (route) => route.fulfill({contentType: 'text/html', body: '<!doctype html><html data-laolao-mode="metre"><head><title>超級碧琪</title></head><body><main id="app"></main></body></html>'}));
    await tab.goto('http://127.0.0.1:30117/settings/general');
    await tab.evaluate(()=>localStorage.setItem('laolao:active-mode','metre'));
    await tab.addScriptTag({path: path.join(root, 'ui', 'injections', 'laolao-dom-watch.js')});
    await tab.evaluate(()=>{const dw=window.Pinkie.domWatch;const watch=dw.watch;window.__skinScopeWatches=[];dw.watch=(selector,...rest)=>{window.__skinScopeWatches.push(selector);return watch.call(dw,selector,...rest)}});
    const {mountControlStyles}=await import('./helpers/control-ui-native.mjs');
    const {controlAssets}=await import('../tools/study-desk/control-assets.mjs');
    await mountControlStyles(tab);
    const {entry}=await controlAssets();
    await tab.addScriptTag({type:'module',url:new URL(entry,new URL(tab.url()).origin).href});
    await tab.waitForFunction(()=>window.__pinkieMetreSkin?.native===true);
    assert.equal(await tab.evaluate(()=>document.documentElement.dataset.laolaoMode),'metre');
    assert.ok(await tab.evaluate(()=>window.__skinScopeWatches.some(s=>s.split(',').map(x=>x.trim()).includes('openclaw-config-page'))),'native skin must register late settings root with shared domWatch, not click/timer polling');
    // 等措辞脚本跑完初始化（sync → attach，里面登记 domWatch.watch 等根节点）：它最后一行才挂 __pinkieMetreWords
    await tab.waitForFunction(() => typeof window.__pinkieMetreWords?.attach === 'function' && Boolean(window.Pinkie?.domWatch), null, {timeout: 3000});
    await tab.evaluate(() => { document.querySelector('#app').innerHTML = '<openclaw-config-page><button class="qs-link-btn">Configure →</button><a> Manage → </a><span>Configure the gateway</span></openclaw-config-page>'; });
    await tab.waitForFunction(() => document.querySelector('#app .qs-link-btn')?.textContent === '设置 →', null, {timeout: 3000});
    assert.equal(await tab.evaluate(() => document.querySelector('#app openclaw-config-page a').textContent), ' 管理 → ');
    assert.equal(await tab.evaluate(() => document.querySelector('#app openclaw-config-page span').textContent), 'Configure the gateway');
    // 设置页重新渲染出新的根节点（路由切回来）：同样换掉
    await tab.evaluate(() => { document.querySelector('#app').innerHTML = '<openclaw-config-page><button class="qs-link-btn">Browse →</button></openclaw-config-page>'; });
    await tab.waitForFunction(() => document.querySelector('#app .qs-link-btn')?.textContent === '浏览 →', null, {timeout: 3000});
    // 离开 Metre：换回英文，之后新出的根节点不再改
    await tab.evaluate(() => document.documentElement.setAttribute('data-laolao-mode', 'classic'));
    await tab.waitForFunction(() => document.querySelector('#app .qs-link-btn')?.textContent === 'Browse →', null, {timeout: 3000});
    await tab.evaluate(() => { document.querySelector('#app').innerHTML = '<openclaw-config-page><button class="qs-link-btn">Connect →</button></openclaw-config-page>'; });
    // domWatch 的 flush 挂在 rAF 上（mutation 回调里 schedule() 请求一帧）：等两帧，保证哪怕要改也已跑完。
    await tab.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
    assert.equal(await tab.evaluate(() => document.querySelector('#app .qs-link-btn').textContent), 'Connect →');
  } finally { await browser.close(); }
});

// ---- 缺陷 6：820 宽能力卡说明不被省略号截掉 ----
test('设置页（Metre）：能力卡说明折行，不用省略号', () => {
  assert.match(inj('laolao-metre-skin.css'), /html\[data-laolao-mode="metre"\][^{]*#laolao-user-settings \.pk-cap__recipe-copy small \{ white-space: normal; overflow: visible; text-overflow: clip;/);
});

// ---- 缺陷 7：模式切换卡不压住底栏的东西 ----
// 真浏览器：经典壳的 .sidebar-brand__identity > .laolao-mode-switcher 带 min-width: 126px，会盖过 Metre 的 width。
// 两份样式一起加载，量卡的真实宽度，算上悬停投影，不能碰到底栏的全屏键（x155）。
// 连接状态现在在账号条上，账号条单独占卡上面一行（不再是卡旁边的小灯）。
test(`侧栏（Metre，真浏览器）：模式切换卡真实宽度 + 投影不碰全屏键，账号条单独一行 (${engine})`, {timeout: 30_000}, async () => {
  const css = inj('laolao-membership.css');
  assert.match(css, /aside\.sidebar:not\(\.sidebar--collapsed\) \.pinkie-connection-status \{ position: static !important; order: -1; flex: 0 0 100% !important;/, '找不到账号条单独一行的规则');
  const browser = await launch();
  try {
    const tab = await browser.newPage({viewport: {width: 1024, height: 768}});
    const page = [
      '<!doctype html><html data-laolao-mode="metre" data-laolao-classic-shell="1"><body style="margin:0">',
      '<aside class="sidebar" style="position:relative;width:260px;height:600px"><div class="sidebar-brand__identity" style="display:flex">',
      '<button class="laolao-mode-switcher laolao-mode-button--plain"><span class="laolao-mode-button__label">Metre</span></button>',
      '</div></aside></body></html>',
    ].join('');
    await tab.route('http://127.0.0.1:30118/**', (route) => route.fulfill({contentType: 'text/html', body: page}));
    await tab.goto('http://127.0.0.1:30118/');
    await tab.addStyleTag({content: await (await import('./helpers/native-classic-shell-css.mjs')).nativeClassicShellCss()});
    for (const name of ['laolao-metre-skin.css', 'laolao-membership.css']) await tab.addStyleTag({path: path.join(root, 'ui', 'injections', name)});
    const width = await tab.evaluate(() => document.querySelector('.laolao-mode-switcher').getBoundingClientRect().width);
    const cardRight = 16 + width + 4;   // 卡在 aside x16 起；悬停投影 4px
    assert.ok(cardRight <= 155, `卡真实宽 ${width}px，含投影到 x${cardRight}，碰到了全屏键（x155）`);
  } finally { await browser.close(); }
});
