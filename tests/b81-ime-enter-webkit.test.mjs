// B81（#426 补测）：macOS 中文输入法组字时按 Enter 上屏，@ 提及弹层不能被这一下选中，也不能把消息发出去。
// Safari / WebKit 的顺序是 compositionend 先到、随后的 keydown 是 isComposing=false + keyCode 229；
// Chromium 是 keydown 先到、isComposing=true。Playwright 没有 IME 接口，这里在真浏览器里按两种顺序派发合成事件，
// 加载正式包原生 Metre 偏好和 Session Tools；下方另以实际原生 composer 验证 Queue Steer IME 及负对照。
import {test, before, after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {installRealControlUi, startRealUiServer, openRealScenePage, launchRealBrowser} from './visual/lib/real-harness.mjs';
import {nativeImmersionGuard,withNativeImmersion} from './helpers/native-immersion-fixture.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const installed=installRealControlUi();
const index=fs.readFileSync(path.join(installed.controlUiDir,'index.html'),'utf8');
const entry='/'+index.match(/<script\b[^>]*type="module"[^>]*src="([^"]+)"/)[1].replace(/^\.?\//,'');
const TOOLS = fs.readFileSync(path.join(installed.controlUiDir,entry.slice(1)),'utf8');
// Exact shipped minified guard patterns; the mutation is restricted to the
// mention controller's takeMentionKey and sendWithMentions boundary.
const PICK_GUARD = /\(\(([\w$]+)\.key===`Enter`\|\|\1\.key===`Tab`\)\&\&!\1\.isComposing\&\&\1\.keyCode!==229\)\{if\(([\w$]+)\.panel\.hidden\?/g;
const SEND_GUARD = /let ([\w$]+)=([\w$]+)\.isComposing\|\|\2\.keyCode===229;if\(([\w$]+)\&\&\3\.items\.length\)/g;
function mutateTools(){
  assert.equal([...TOOLS.matchAll(PICK_GUARD)].length,1);
  assert.equal([...TOOLS.matchAll(SEND_GUARD)].length,1);
  const broken=TOOLS.replace(PICK_GUARD,'(($1.key===`Enter`||$1.key===`Tab`)){if($2.panel.hidden?').replace(SEND_GUARD,'let $1=!1;if($3&&$3.items.length)');
  assert.notEqual(broken,TOOLS);return broken;
}
const SESSION = 'agent:metre:dashboard:main';
const OTHER = {key: 'agent:metre:dashboard:s1', title: '周报草稿'};

const HELPER = `
// The fixture represents the already-mounted, ready native chat pane; use a real div
// rather than upgrading an incomplete <openclaw-chat-pane> custom element.
const originalQuery=document.querySelector.bind(document);
document.querySelector=(sel)=>sel==='openclaw-chat-pane'||sel==='openclaw-chat-pane[active]'?originalQuery('#seat2-host'):originalQuery(sel);
window.b81 = {sent: 0, hooks: 0, handled: []};
window.__laolaoSidebar = {mode: 'metre', gwRequest: async (method) => {
  if (method === 'sessions.list') return {sessions: [{key: ${JSON.stringify(OTHER.key)}, label: ${JSON.stringify(OTHER.title)}, updatedAt: 2}]};
  if (method === 'pinkie.session.search') return {ok: true, results: [${JSON.stringify(OTHER)}]};
  if (method === 'pinkie.session.digest') return {ok: true, title: ${JSON.stringify(OTHER.title)}, excerpt: '本周进度'};
  if (method === 'pinkie.fs.status') return {bound: false};
  return {ok: false, error: 'stub'};
}};
document.querySelector('openclaw-chat-pane').state = {sessionKey: ${JSON.stringify(SESSION)}, chatAttachments: [], handleSendChat: async (text) => { window.b81.handled.push(text); }};
const ta = () => document.querySelector('#b81-input');
ta().addEventListener('keydown', (e) => {
  if (e.isComposing || e.keyCode === 229) return;
  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); window.b81.sent += 1; }
});
const setValue = (value, composing) => {
  const t = ta(); t.value = value; t.setSelectionRange(value.length, value.length);
  t.dispatchEvent(new InputEvent('input', {bubbles: true, isComposing: composing, inputType: composing ? 'insertCompositionText' : 'insertText', data: value}));
};
const enter = (init) => {
  const ev = new KeyboardEvent('keydown', {key: 'Enter', code: 'Enter', bubbles: true, cancelable: true, composed: true, ...init});
  if (ev.keyCode !== init.keyCode) Object.defineProperty(ev, 'keyCode', {get: () => init.keyCode});
  return ev;
};
window.b81.compose = (steps) => {
  const t = ta(); t.focus();
  const base = t.value;
  t.dispatchEvent(new CompositionEvent('compositionstart', {bubbles: true, data: ''}));
  for (const s of steps) { t.dispatchEvent(new CompositionEvent('compositionupdate', {bubbles: true, data: s})); setValue(base + s, true); }
};
window.b81.commit = (order, data) => {
  const t = ta();
  const end = () => t.dispatchEvent(new CompositionEvent('compositionend', {bubbles: true, data}));
  const down = enter(order === 'webkit' ? {isComposing: false, keyCode: 229} : {isComposing: true, keyCode: 229});
  if (order === 'webkit') { end(); t.dispatchEvent(down); } else { t.dispatchEvent(down); end(); }
  return {keyCode: down.keyCode, isComposing: down.isComposing};
};
window.b81.look = () => ({value: ta().value, sent: window.b81.sent, hooks: window.b81.hooks, handled: window.b81.handled.length,
  popup: Boolean(document.querySelector('.pinkie-mention .pinkie-mention__item'))});
`;
// Product 的两个 Enter 钩子及原生 immersion 都取实际守卫，挂在 session-tools 之后；原生 Queue Steer 单独覆盖。
// 守卫放行一次就 hooks + 1。修复前它们只看 isComposing，WebKit 上屏那一下（isComposing=false、229）会被当成发送。
const HOOK_FILES = ['laolao-resume.js', 'native immersion', 'laolao-companion.js'];
const HOOK_RE = /document\.addEventListener\("keydown", \((e|event)\) => \{\n\s+(if \(\1\.key !== "Enter"[^\n]*\) return;)\n/;
const guards = (strip229) => HOOK_FILES.map((f) => {
  if(f==='native immersion'){
    // Preserve the pre-existing extracted-guard counter test using the
    // exact bundled guard terms. The actual native module is also tested
    // below with the precise compiled guard mutation and visible ghost.
    const m=nativeImmersionGuard(TOOLS);
    const arg=m[1];
    const terms=m[0].slice(m[0].indexOf('{')+1,m[0].indexOf('||'+arg+'.target'))
      .replaceAll('`','"').replace(m[2]+'()','isRunning()').replace(/\|\|/g,' || ').replace(/!==/g,' !== ').replace(/===/g,' === ');
    const line='if ('+terms+') return;';
    return {f,arg,line:strip229?line.replace(' || '+arg+'.keyCode === 229',''):line};
  }
  const m = read('ui/injections/' + f).match(HOOK_RE);
  assert.ok(m, f + ' 的 Enter 守卫行');
  return {f, arg: m[1], line: strip229 ? m[2].replace(` || ${m[1]}.keyCode === 229`, '') : m[2]};
});
const hookScript = (list) => 'const isRunning = () => false;\n' + list.map(({arg, line}) =>
  `document.addEventListener('keydown', (${arg}) => { ${line} window.b81.hooks += 1; }, true);`).join('\n');
const HOOK = hookScript(guards(false));
const PAGE = `<!doctype html><html data-laolao-mode="metre"><body><div id="seat2-host" active><div class="agent-chat__input"><div class="agent-chat__composer-combobox"><textarea id="b81-input"></textarea></div></div></div></body></html>`;

async function open(browser, {sendKey, tools = TOOLS, hook = HOOK, stepTimeout = 5000}) {
  const tab = await browser.newPage();
  // 卡住的一步直接报出是哪一步，而不是吃满整条用例的超时、把原始错误吞掉。
  tab.setDefaultTimeout(stepTimeout);
  await tab.route('**/*', route => route.abort());
  await tab.routeWebSocket('**/*', socket => socket.close());
  await tab.route('http://127.0.0.1:30118/**', (route) => {
    const pathname=new URL(route.request().url()).pathname;
    if(pathname===entry)return route.fulfill({contentType:'text/javascript',body:tools});
    if(pathname.startsWith('/assets/')) return route.fulfill({path:path.join(installed.controlUiDir,'assets',path.basename(pathname))});
    return route.fulfill({contentType:'text/html',body:PAGE});
  });
  await tab.goto('http://127.0.0.1:30118/chat?session=' + encodeURIComponent(SESSION));
  await tab.evaluate(()=>sessionStorage.setItem('laolao:startup-home-seen','1'));
  await tab.evaluate((v) => { v ? localStorage.setItem('pinkie.metre.prefs.sendKey', v) : localStorage.removeItem('pinkie.metre.prefs.sendKey'); }, sendKey);
  for (const content of [HELPER, hook]) await tab.addScriptTag({content});
  await tab.evaluate(()=>{window.b81.bridge=window.__laolaoSidebar;});
  await tab.addScriptTag({type:'module',url:'http://127.0.0.1:30118'+entry});
  await tab.waitForFunction(()=>window.__pinkieMetrePrefsNative===true&&typeof window.PinkieSessionTools?.expandMentions==='function');
  await tab.evaluate(()=>{window.__laolaoSidebar=window.b81.bridge;});
  return tab;
}
const look = (tab) => tab.evaluate(() => window.b81.look());
// settle 的作用是等 compose/commit 派发的事件里那串微任务链（showMentions -> mentionCandidates -> mock 的 gwRequest）跑完，
// 不是等渲染；两帧 rAF 之间浏览器必定先把已排队的微任务清空，比固定 120ms 快且不靠猜时间。
const settle = (tab) => tab.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));

async function mentionThenCompose(tab, order) {
  const ta = tab.locator('#b81-input');
  await ta.click();
  await ta.pressSequentially('@');
  await tab.waitForSelector('.pinkie-mention .pinkie-mention__item', {timeout: 5000});
  await tab.evaluate(() => window.b81.compose(['z', 'zhou', '周报']));
  await settle(tab);
  const down = await tab.evaluate((o) => window.b81.commit(o, '周报'), order);
  await settle(tab);
  return {down, after: await look(tab)};
}

// 整个文件只启动一次浏览器，放在 before 里：CI 全量并发时冷启动可达数十秒，算进第一条真浏览器用例（恰好是 Ctrl + Enter 那条）
// 就会把它的 60s 吃满，Windows 上同一条也因此 18s。用例自己只计页面里的步骤。
const engine = process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium';
let browser = null, skipReason = '', launchMs = 0, warmMs = 0;
before(async () => {
  const {playwright} = await import('../tools/study-desk/harness.mjs');
  let lib;
  try { lib = playwright(); } catch { skipReason = 'Playwright is not installed here'; return; }
  const t0 = Date.now();
  const channel = process.env.PINKIE_UI_CHANNEL;
  try { browser = await launchRealBrowser(engine === 'chromium' && ['chrome','msedge'].includes(channel) ? channel : engine, lib); }
  catch (error) { skipReason = 'no browser: ' + error.message.split('\n')[0]; return; }
  launchMs = Date.now() - t0;
  // 第一张页面（渲染进程、首次 goto / 注入脚本 / 首次键盘输入）在 CI 上也要冷启动十几秒：
  // #491 首轮 Linux 上「选了 Ctrl + Enter」仍要 19.6s，紧随其后的「默认 Enter」只要 1.8s。同样放在这里走一遍预热。
  const t1 = Date.now();
  const warm = await open(browser, {sendKey: '', stepTimeout: 60_000});
  await mentionThenCompose(warm, 'chromium');
  await warm.close();
  warmMs = Date.now() - t1;
}, {timeout: 180_000});
after(async () => { await browser?.close(); installed.cleanup(); });

async function withBrowser(t, fn) {
  if (!browser) { t.skip(skipReason || 'no browser'); return; }
  if (launchMs) { t.diagnostic(`${engine} 启动 ${launchMs}ms、首张页面预热 ${warmMs}ms（在 before 里，不计入用例）`); launchMs = 0; }
  await fn(browser, engine);
}

test('B81 前提：两处 Enter 守卫都在编译后的原生 Session Tools，Metre 拦截也认 isComposing / 229', () => {
  assert.equal([...TOOLS.matchAll(PICK_GUARD)].length,1,'提及弹层 Enter / Tab 选中的守卫');
  assert.equal([...TOOLS.matchAll(SEND_GUARD)].length,1,'带提及发送的守卫');
  // Native guard verified by the actual compiled module and both event orders below.
});

for (const sendKey of ['modifier-enter', '']) {
  const label = sendKey ? '选了 Ctrl + Enter' : '默认 Enter';
  test(`B81 真浏览器（${label}）：输入法组字按 Enter 上屏不选中提及项、不发送；上屏后再按 Enter 才选中；带提及组字上屏也不发`, {timeout: 60_000}, async (t) => {
    await withBrowser(t, async (browser, engine) => {
      for (const order of ['webkit', 'chromium']) {
        const tab = await open(browser, {sendKey});
        const tag = `${engine} / ${order} 顺序 / ${label}`;
        const {down, after} = await mentionThenCompose(tab, order);
        t.diagnostic(`${tag}: keydown keyCode=${down.keyCode} isComposing=${down.isComposing} hooks=${after.hooks}`);
        assert.equal(down.keyCode, 229, tag + '：合成 keydown 的 keyCode 要是 229');
        assert.deepEqual(after, {value: '@周报', sent: 0, handled: 0, hooks: 0, popup: true}, tag + '：上屏这一下不选中、不发送、共用 Enter 钩子不放行、弹层还在');

        const ta = tab.locator('#b81-input');
        await ta.press('Enter');
        const picked = await look(tab);
        assert.equal(picked.value, `@「${OTHER.title}」 `, tag + '：上屏后再按 Enter 选中提及项');
        assert.deepEqual([picked.sent, picked.handled, picked.popup], [0, 0, false], tag + '：选中不发送、弹层关掉');

        await tab.evaluate(() => window.b81.compose(['qing', '请看']));
        await settle(tab);
        const hooksBefore = (await look(tab)).hooks;
        await tab.evaluate((o) => window.b81.commit(o, '请看'), order);
        await settle(tab);
        const composed = await look(tab);
        assert.equal(composed.value, `@「${OTHER.title}」 请看`, tag);
        assert.deepEqual([composed.sent, composed.handled, composed.hooks], [0, 0, hooksBefore], tag + '：带提及时组字上屏的 Enter 不走带提及发送、共用钩子不放行');

        if (sendKey) {
          await ta.press('Enter');
          assert.equal((await look(tab)).handled, 0, tag + '：单按 Enter 照 I7 只换行');
          await ta.press('Control+Enter');
        } else {
          await ta.press('Enter');
        }
        await tab.waitForFunction(() => window.b81.handled.length > 0, null, {timeout: 5000});
        const sent = await look(tab);
        assert.deepEqual([sent.handled, sent.sent], [1, 0], tag + '：正常发送键带着提及发出去一次，原生不重复发');
        await tab.close();
      }
    });
  });
}

test('B81 前提：三个 Enter 钩子（含原生沉浸）的守卫行都认 keyCode 229（同一行，不加行）', () => {
  for (const {f, arg, line} of guards(false)) assert.ok(line.includes(`${arg}.isComposing || ${arg}.keyCode === 229`), f + '：' + line);
});

test('B81 反例：去掉三个 Enter 钩子（含原生沉浸）守卫里的 229，WebKit 顺序上屏那一下就会被当成发送 Enter（Chromium 顺序靠 isComposing 仍拦得住）', {timeout: 60_000}, async (t) => {
  const stripped = guards(true);
  for (const {f, line} of stripped) assert.ok(!line.includes('229'), f);
  await withBrowser(t, async (browser, engine) => {
    for (const order of ['webkit', 'chromium']) {
      const tab = await open(browser, {sendKey: 'modifier-enter', hook: hookScript(stripped)});
      const {after} = await mentionThenCompose(tab, order);
      assert.equal(after.hooks, order === 'webkit' ? HOOK_FILES.length : 0, `${engine} / ${order}：去掉 229 后共用钩子放行次数`);
      assert.deepEqual([after.value, after.sent, after.handled], ['@周报', 0, 0], `${engine} / ${order}`);
      await tab.close();
    }
  });
});

test('B81 反例：去掉 session-tools 的 isComposing / 229 守卫，组字上屏的 Enter 就会误选中提及项（两种顺序都抓得住）', {timeout: 60_000}, async (t) => {
  const broken=mutateTools();
  await withBrowser(t, async (browser, engine) => {
    for (const order of ['webkit', 'chromium']) {
      const tab = await open(browser, {sendKey: 'modifier-enter', tools: broken});
      const {after} = await mentionThenCompose(tab, order);
      assert.equal(after.value, `@「${OTHER.title}」 `, `${engine} / ${order}：守卫去掉后上屏这一下就被当成选中`);
      await tab.close();
    }
  });
});

// The fourth IME contract now lives in the bundled native composer keydown
// and Queue Steer interception path, not another document-level hook.
// Mutate only the exact shipped composer guard in a temporary installation,
// never the Product source or a recreated guard in the test.
// Each positive/negative pair keeps its 120s limit. WPE's cold full-page
// opens can make four sequential pages exceed that single global deadline,
// despite all semantic checks passing. Keep all four cases and all assertions
// in separate file-level tests rather than inflating a timeout for one case.
for(const negative of [false,true]) test(`B81 原生 Queue Steer 真页：${negative?'去掉 229 的反例只在 WebKit 顺序误追加':'两种 IME 顺序不触发追加'}`, {timeout: 120_000}, async t => {
  assert.ok(browser, skipReason || 'real browser unavailable');
  const installed = installRealControlUi();
  let server;
  try {
    // installRealControlUi may return a shared cached bundle. Only mutate a
    // private, dereferenced copy owned by this run.
    const control = path.join(installed.runDir, 'native-ime-guard-control-ui');
    fs.cpSync(installed.controlUiDir, control, {recursive:true, dereference:true});
    assert.ok(fs.realpathSync(control).startsWith(fs.realpathSync(installed.runDir)+path.sep),'private control UI copy');
    assert.notEqual(fs.realpathSync(control),fs.realpathSync(installed.controlUiDir),'never mutate the installed cache');
    const index = path.join(control, 'index.html');
    assert.doesNotMatch(fs.readFileSync(index,'utf8'), /laolao-queue-steer\.js/,'retired injection must not load');
    assert.equal(fs.existsSync(path.join(control,'laolao-queue-steer.js')),false,'retired injection is absent from the installed UI');
    const assets=path.join(control,'assets');
    const pattern=/(composerComposing\|\|([\w$]+)\.isComposing)\|\|\2\.keyCode===229(?=\)return)/g;
    const candidates=fs.readdirSync(assets).filter(name=>/^chat-page-.*\.js$/.test(name)).map(name=>path.join(assets,name)).filter(file=>[...fs.readFileSync(file,'utf8').matchAll(pattern)].length);
    assert.equal(candidates.length,1,'唯一的真实 composer IME 守卫模块');
    const file=candidates[0], original=fs.readFileSync(file,'utf8');
    assert.ok(fs.realpathSync(file).startsWith(fs.realpathSync(control)+path.sep),'mutated asset must belong to the private copy');
    assert.equal([...original.matchAll(pattern)].length,1,'唯一的 composer IME 229 守卫');
    const broken=original.replace(pattern,'$1');
    assert.notEqual(broken,original,'精确反例确已移除原生 composer 229 守卫');
    server=await startRealUiServer({...installed,controlUiDir:control,ports:[0]});
    const isolated={async newContext(options){
      const context=await browser.newContext(options);
      await context.route('**/*',route=>{
        const url=new URL(route.request().url());
        return url.origin===server.origin||['data:','blob:','about:'].includes(url.protocol)?route.continue():route.abort();
      });
      await context.routeWebSocket('**/*',socket=>socket.close());
      return context;
    }};
    fs.writeFileSync(file,negative?broken:original);
    for(const order of ['webkit','chromium']) {
        const {page,context,pageErrors,failedRequests}=await openRealScenePage(isolated,server.origin,'long-conversation','day');
        try {
          const setup=await page.evaluate(()=>{
            const pane=document.querySelector('openclaw-chat-pane'),st=pane.state;
            const calls=window.b81Native={calls:[],next:0};
            window.__fake.state.activeRuns.add('ime-test-run');
            window.__fake.setTransport({autoCompleteNormal:false});
            st.connected=true;st.chatRunId='ime-test-run';st.chatStream='synthetic running';st.chatSending=false;st.chatQueue=[];
            st.handleSendChat=async function(){
              const text=st.chatMessage,id='ime-'+(++calls.next);
              calls.calls.push(['send',text]);
              st.chatQueue=[...st.chatQueue,{id,text,sessionKey:st.sessionKey,sendAttempts:0}];
              st.handleChatDraftChange('');pane.requestUpdate();
            };
            st.steerQueuedChatMessage=async function(id){
              calls.calls.push(['steer',id]);
              st.chatQueue=st.chatQueue.map(row=>row.id===id?{...row,kind:'steered',pendingRunId:st.chatRunId}:row);
              pane.requestUpdate();return {status:'accepted'};
            };
            st.handleAbortChat=async function(options){calls.calls.push(['abort',this===st,options?.preserveDraft,st.chatRunId]);};
            st.retryQueuedChatMessage=async function(id){
              const item=st.chatQueue.find(row=>row.id===id);
              calls.calls.push(['retry',id,this===st,st.chatRunId,item?.text,item?.sessionKey===st.sessionKey]);
              st.chatQueue=st.chatQueue.filter(row=>row!==item);pane.requestUpdate();
            };
            window.__laolaoQueueRecovery={pruneDelivered:async()=>[]};
            pane.requestUpdate();
            return {legacy:!!window.__laolaoQueueSteer,key:st.sessionKey};
          });
          assert.equal(setup.legacy,false,'原生队列所有者，旧注入不存在');
          const input=page.locator('openclaw-chat-pane .agent-chat__composer-combobox textarea').first();
          await input.fill('');
          const before=await page.evaluate(()=>window.b81Native.calls.length);
          assert.equal(before,0);
          const commit=await input.evaluate((el,order)=>{
            el.focus();
            el.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true,data:''}));
            el.value='合成中文草稿';
            el.setSelectionRange(el.value.length,el.value.length);
            el.dispatchEvent(new InputEvent('input',{bubbles:true,isComposing:true,inputType:'insertCompositionText',data:el.value}));
            const end=()=>el.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true,data:el.value}));
            const down=new KeyboardEvent('keydown',{key:'Enter',code:'Enter',bubbles:true,cancelable:true,composed:true,isComposing:order==='chromium',keyCode:229});
            if(down.keyCode!==229)Object.defineProperty(down,'keyCode',{get:()=>229});
            if(order==='webkit'){end();el.dispatchEvent(down);}else{el.dispatchEvent(down);end();}
            return {keyCode:down.keyCode,isComposing:down.isComposing};
          },order);
          assert.equal(commit.keyCode,229);
          assert.equal(commit.isComposing,order==='chromium');
          const leaked=negative&&order==='webkit';
          const readNative=()=>page.evaluate(()=>({calls:window.b81Native.calls,queue:document.querySelector('openclaw-chat-pane').state.chatQueue.map(row=>[row.id,row.kind]),draft:document.querySelector('openclaw-chat-pane textarea').value,run:document.querySelector('openclaw-chat-pane').state.chatRunId}));
          if(!leaked){
            await settle(page);
            const got=await readNative();
            t.diagnostic(JSON.stringify({negative,order,commit,got}));
            assert.deepEqual(got.calls,[],'IME 上屏不提交，也不触发追加');
            assert.deepEqual(got.queue,[]);
            assert.equal(got.draft,'合成中文草稿');
            assert.equal(got.run,'ime-test-run','有效 IME 守卫不得中断旧轮');
            await input.press('Enter');
          }
          // #468/#1669: an ordinary Enter (or the deliberately broken IME
          // guard) must enqueue once and interrupt, not steer into the old run.
          await page.waitForFunction(()=>window.b81Native.calls.some(row=>row[0]==='abort'));
          const interrupted=await readNative();
          t.diagnostic(JSON.stringify({negative,order,commit,interrupted}));
          assert.deepEqual(interrupted.calls,[['send','合成中文草稿'],['abort',true,true,'ime-test-run']],leaked?'移除 229 的反例必须触发错误追加':'普通 Enter 恰好追加一次，验证经过原生链');
          assert.deepEqual(interrupted.queue,[['ime-1',undefined]]);
          assert.equal(interrupted.run,'ime-test-run','旧轮尚未终态时不得重发');
          await page.evaluate(()=>{const pane=document.querySelector('openclaw-chat-pane'),st=pane.state;st.chatRunId=null;st.chatStream=null;st.chatSending=false;window.__fake.state.activeRuns.delete('ime-test-run');pane.requestUpdate();});
          await page.waitForFunction(()=>window.b81Native.calls.some(row=>row[0]==='retry'));
          await page.waitForFunction(()=>document.querySelector('openclaw-chat-pane').queueSteer.diagnostics().pendingInterrupts===0);
          const sent=await readNative();
          assert.deepEqual(sent.calls,[['send','合成中文草稿'],['abort',true,true,'ime-test-run'],['retry','ime-1',true,null,'合成中文草稿',true]]);
          assert.deepEqual(sent.queue,[]);
          assert.equal(sent.run,null);
          assert.deepEqual(pageErrors,[]);assert.deepEqual(failedRequests,[]);
        }finally{await context.close();}
    }
  } finally {
    try{await server?.close();}finally{installed.cleanup();}
  }
});

test('B81 native immersion real module: both IME orders suppress fly-away; removing 229 breaks only WebKit order',{timeout:120000},async()=>{
  for(const broken of [false,true]){
    await withNativeImmersion(async page=>{
      const result=await page.evaluate(async()=>{
        const ta=document.querySelector('textarea');
        const fire=async(isComposing,keyCode)=>{
          const ev=new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true,isComposing});
          Object.defineProperty(ev,'keyCode',{get:()=>keyCode});
          ta.dispatchEvent(ev);
          const count=document.querySelectorAll('.r3-ghost').length;
          // Do not amputate the native animation between steps. Wait for its
          // real completion and cleanup, which also keeps WebKit layout stable.
          await Promise.all(document.getAnimations().filter(a=>a.effect?.target?.classList?.contains('r3-ghost')).map(a=>a.finished));
          return count;
        };
        return [await fire(false,229),await fire(true,229),await fire(false,13)];
      });
      assert.deepEqual(result,[broken?1:0,0,1],broken?'negative native module':'actual shipped native guard');
    },{broken});
  }
});
