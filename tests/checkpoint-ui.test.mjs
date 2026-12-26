// M6「回到这一轮之前」界面（设计-M6 第一节、第六节第 2 条）：静态页 + 假网关，真浏览器跑。
// PINKIE_IMAGE_UI_ENGINE=webkit 时走 WebKit（按键用 Alt+Tab），默认 Chromium。
import {after, test} from 'node:test';
import assert from 'node:assert/strict';
import * as H from './visual/lib/real-harness.mjs';
import {controlStyles} from '../tools/study-desk/control-assets.mjs';

const engine = process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium';
const TAB = engine==='webkit' && process.platform==='darwin' ? 'Alt+Tab' : 'Tab';
const SHIFT_TAB = engine==='webkit' && process.platform==='darwin' ? 'Alt+Shift+Tab' : 'Shift+Tab';
let harnessPromise = null;
async function closeHarness({installed, server, browser}) {
  try { await browser?.close(); }
  finally {
    try { await server?.close(); }
    finally { installed?.cleanup(); }
  }
}
const harness = () => (harnessPromise ??= (async () => {
  const h = {};
  try {
    h.installed = H.installRealControlUi();
    h.server = await H.startRealUiServer({...h.installed,ports:[0]});
    h.browser = await H.launchRealBrowser(engine);
    return h;
  } catch (error) {
    await closeHarness(h);
    throw error;
  }
})());
after(async () => {
  const h = await harnessPromise?.catch(() => null);
  if (h) await closeHarness(h);
});

const KEY = H.sceneMeta('long-conversation').sessionKey;
const HISTORY = [
  {id: 'u1', role: 'user', content: '第一句', __openclaw: {id: 'E-u1'}},
  {id: 'a1', role: 'assistant', content: '答一', __openclaw: {id: 'E-a1'}},
  {id: 'u2', role: 'user', content: '第二句', __openclaw: {id: 'E-u2'}},
  {id: 'a2a', role: 'assistant', content: '答二上', __openclaw: {id: 'E-a2a'}},
  {id: 'a2b', role: 'assistant', content: '答二下', __openclaw: {id: 'E-a2b'}},
  {id: 'u3', role: 'user', content: '第三句', __openclaw: {id: 'E-u3'}},
  {id: 'a3', role: 'assistant', content: '答三', __openclaw: {id: 'E-a3'}},
];
const LIST = {ok: true, running: false, turns: [
  {turn: 1, userEntryId: 'E-u1', assistantEntryIds: ['E-a1'], auditIncomplete: false},
  {turn: 2, userEntryId: 'E-u2', assistantEntryIds: ['E-a2a', 'E-a2b'], auditIncomplete: true},
]};
const PREVIEW = {ok: true, turn: 2, running: false, text: '第二句',
  restore: [{path: 'notes/a.txt', action: 'modify'}, {path: 'new.txt', action: 'delete'}],
  conflicts: [{path: 'shared/b.txt', action: 'modify'}],
  unrecoverable: [{path: 'big.bin', reason: 'too-large'}],
  auditIncomplete: [2]};
const RESTORE = {ok: true, turn: 2, restored: 2, skipped: [], unrecoverable: [{path: 'big.bin', reason: 'too-large'}]};

function initScript(list,preview,restore,state) {
  const history = HISTORY.map((m,i)=>({...m,content:[{type:'text',text:m.content}],timestamp:H.FROZEN_TIME_MS-900000+i*60000,stopReason:'stop'}));
  return new Function(`
Object.defineProperty(window,'__fakeSeedHistory',{configurable:true,get:()=>${JSON.stringify(history)},set(){}});
window.__calls=[];
// Seed the fake gateway, not just the pane: resume's persisted-final
// reconciliation correctly clears a local run whenever sessions.list says idle.
const activeRun=${JSON.stringify(state.chatRunId||null)};
if(activeRun){
  let gateway;
  Object.defineProperty(window,'__fake',{configurable:true,get:()=>gateway,set:value=>{
    gateway=value;
    gateway.state.activeRuns.add(activeRun);
    window.__fakeRunStatus={active:true,runId:activeRun,phase:'working',review:{phase:'idle'},continuations:{tier:0,integrity:0},missing:[]};
  }});
}
window.__resp={'pinkie.checkpoint.list':${JSON.stringify(list)},'pinkie.checkpoint.preview':${JSON.stringify(preview)},'pinkie.checkpoint.restore':${JSON.stringify(restore)}};
let restored=false;
window.__ckptHistoryPending=new Set();
window.__ckptInitialPageRead=false;
const patch=Cls=>{
  if(!Cls?.prototype||Cls.prototype.__ckptFixture)return;
  const orig=Cls.prototype.send,raw=Cls.prototype._raw;
  Cls.prototype._raw=function(frame){
    const paged=window.__ckptHistoryPending.delete(frame?.id);
    if(paged&&frame?.ok&&!restored)window.__ckptInitialPageRead=true;
    return raw.call(this,frame);
  };
  Cls.prototype.send=function(data){
    let f;try{f=JSON.parse(data)}catch{};
    if(f?.type==='req'&&f.method==='chat.history'&&Number.isInteger(f.params?.offset)){
      window.__ckptHistoryPending.add(f.id);
    }
    if(f?.type==='req'&&(Object.hasOwn(window.__resp,f.method)||(f.method==='chat.history'&&restored))){
      window.__calls.push({method:f.method,params:f.params});
      const payload=f.method==='chat.history'?{sessionKey:f.params.sessionKey,messages:${JSON.stringify(history.slice(0,2))},hasMore:false,totalMessages:2}:window.__resp[f.method];
      if(f.method==='pinkie.checkpoint.restore'&&payload?.ok){
        restored=true;
        // Every real server reader must observe the same restored transcript.
        window.__fake.state.history.splice(2);
        window.__resp['pinkie.checkpoint.list']={ok:true,running:false,turns:[]};
      }
      Promise.resolve().then(()=>this._raw({type:'res',id:f.id,ok:true,payload}));
      return;
    }
    return orig.call(this,data);
  };
  Cls.prototype.__ckptFixture=true;
};
let cur=window.WebSocket;Object.defineProperty(window,'WebSocket',{configurable:true,get:()=>cur,set:v=>{patch(v);cur=v}});
`);
}
async function open({key=KEY,list=LIST,preview=PREVIEW,restore=RESTORE,state={},css=''}={}) {
  const h=await harness();
  const scene=await H.openRealScenePage(h.browser,h.server.origin,'long-conversation','day',{initScript:initScript(list,preview,restore,state)});
  const {page,context}=scene;
  try {
    await page.setViewportSize({width:1000,height:800});
    if(css)await page.addStyleTag({content:css});
    await page.waitForFunction(()=>window.__calls.some(c=>c.method==='pinkie.checkpoint.list'));
    await page.waitForFunction(count=>document.querySelectorAll('.pinkie-ckpt').length===count,(list.turns||[]).length);
    await page.waitForFunction(()=>document.querySelector('openclaw-chat-pane')?.state?.connected
      && !document.querySelector('openclaw-chat-pane')?.state?.chatLoading);
    // Complete the real initial persisted-terminal reconciliation before the
    // checkpoint interaction. The harness freezes Date.now, so this ordinary
    // probe's existing cadence remains frozen too; no RPC is suppressed.
    if(!state.chatRunId){
      await page.waitForFunction(()=>typeof window.__laolaoTerminalSync?.reconcile==='function');
      await page.evaluate(()=>window.__laolaoTerminalSync.reconcile());
      await page.waitForFunction(()=>window.__ckptInitialPageRead&&window.__ckptHistoryPending.size===0);
      await page.evaluate(()=>document.querySelector('openclaw-chat-pane')?.updateComplete);
    }
    if(state.chatRunId){
      await page.waitForFunction(()=>document.querySelector('openclaw-chat-pane')?.state?.connected
        && [...window.__fake.state.sockets].some(socket=>socket.readyState===1&&socket.subscribedSessions));
      // The running server has not emitted a terminal event. Establish the
      // pane's local run through the real gateway handler, with no new reply
      // content, so the original checkpoint/history fixture remains intact.
      await page.evaluate(({runId,key})=>{
        for(const socket of window.__fake.state.sockets){
          if(socket.readyState!==1||!socket.subscribedSessions)continue;
          socket._event('agent',{sessionKey:key,runId,stream:'lifecycle',data:{phase:'start'}});
          socket._event('chat',{sessionKey:key,runId,state:'delta',message:{role:'assistant',content:[]}});
        }
      },{runId:state.chatRunId,key});
      await page.waitForFunction(runId=>window.__fake.state.activeRuns.has(runId)
        && document.querySelector('openclaw-chat-pane')?.state?.chatRunId===runId,state.chatRunId);
    }
    // The previous standalone fixture passed read-only keys directly to the
    // old renderer. Exercise an actual native pane render at each equivalent
    // key, synchronously, before the enclosing harness route reasserts its
    // own (ordinary) session key.
    if(key!==KEY) await page.evaluate(key=>{
      const pane=document.querySelector('openclaw-chat-pane');
      pane.state.sessionKey=key;
      pane.requestUpdate();
      pane.performUpdate();
      window.__readonlyCheckpointProbe={key:pane.state.sessionKey,buttons:document.querySelectorAll('.pinkie-ckpt').length,view:pane.checkpointNative.view()};
    },key);
    assert.equal(await page.locator('script[src*="laolao-checkpoint.js"]').count(),0);
    assert.equal(await page.locator('link[href*="laolao-checkpoint.css"]').count(),0);
    // The real footer has other action buttons. Insert a neutral predecessor
    // immediately before the first native checkpoint, not a fake checkpoint.
    await page.evaluate(()=>{
      const first=document.querySelector('.pinkie-ckpt');
      if(first){const before=document.createElement('button');before.id='before';before.textContent='前';first.before(before);}
    });
    return {page,close:async()=>{const errors=scene.pageErrors.slice(),failed=scene.failedRequests.slice();await context.close();assert.deepEqual(errors,[]);assert.deepEqual(failed,[]);}};
  }catch(error){await context.close();throw error;}
}
const keys = page => page.$$eval('.pinkie-ckpt', nodes => nodes.map(n => ({
  bubble: [...n.closest('.chat-group').querySelectorAll('.chat-bubble[data-message-id]')].at(-1)?.dataset.messageId, footer: Boolean(n.closest('.chat-group-footer-actions')), entryId: n.dataset.entryId, turn: n.dataset.turn,
  label: n.querySelector('.pinkie-ckpt__btn').textContent.trim(), disabled: n.querySelector('.pinkie-ckpt__btn').getAttribute('aria-disabled'),
  tabIndex: n.querySelector('.pinkie-ckpt__btn').tabIndex, hint: getComputedStyle(n.querySelector('.pinkie-ckpt__hint')).display !== 'none'})));
const calls = (page, method) => page.evaluate(m => window.__calls.filter(c => c.method === m).map(c => c.params), method);
const flush = page => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
async function clickKey(page, bubble = 'msg:a2b') {
  const sel = `[data-message-id="${bubble}"]`;
  await page.hover(sel);
  await page.click(`.chat-group:has(${sel}) .pinkie-ckpt__btn`);
  await page.waitForSelector('.pinkie-ckpt-modal');
}

test('跑完且 list 里有的轮才有键；每轮只在最后一条回答上；键可用、能 Tab 到', async () => {
  const {page, close} = await open();
  try {
    assert.deepEqual(await keys(page), [
      {bubble: 'msg:a1', footer: true, entryId: 'E-a1', turn: '1', label: '回到这一轮之前', disabled: null, tabIndex: 0, hint: false},
      {bubble: 'msg:a2b', footer: true, entryId: 'E-a2b', turn: '2', label: '回到这一轮之前', disabled: null, tabIndex: 0, hint: false},
    ]);
    assert.deepEqual(await calls(page, 'pinkie.checkpoint.list'), [{sessionKey: KEY}]);
    await page.focus('#before');
    await page.keyboard.press(TAB);
    assert.equal(await page.evaluate(() => document.activeElement.closest('.pinkie-ckpt')?.dataset.entryId), 'E-a1');
    // WebKit can report the focus change before committing the :focus-within style.
    await page.waitForFunction(()=>{
      const key=document.querySelector('.pinkie-ckpt[data-entry-id="E-a1"]');
      return key?.contains(document.activeElement)&&getComputedStyle(key).opacity==='1';
    });
    assert.equal(await page.$eval('.pinkie-ckpt[data-entry-id="E-a1"]', n => getComputedStyle(n).opacity), '1', 'focus-within 时键要显出来');
  } finally { await close(); }
});

test('在跑时键是灰的、不进 Tab 序列、旁边写「先停下再回退」，点了不调 preview', async () => {
  for (const variant of [{state: {chatRunId: 'run-1'}}, {list: {...LIST, running: true}}]) {
    const {page, close} = await open(variant);
    try {
      await page.waitForFunction(() => document.querySelectorAll('.pinkie-ckpt[data-busy]').length === 2);
      for (const k of await keys(page)) { assert.equal(k.disabled, 'true'); assert.equal(k.tabIndex, -1); assert.equal(k.hint, true); }
      assert.equal(await page.$eval('.pinkie-ckpt__hint', n => n.textContent), '先停下再回退');
      await page.focus('#before');
      await page.keyboard.press(TAB);
      assert.equal(await page.evaluate(() => Boolean(document.activeElement.closest('.pinkie-ckpt'))), false);
      await page.hover('[data-message-id="msg:a2b"]');
      await page.click('.chat-group:has([data-message-id="msg:a2b"]) .pinkie-ckpt__btn', {force: true});
      await flush(page);
      assert.deepEqual(await calls(page, 'pinkie.checkpoint.preview'), []);
      assert.equal(await page.$('.pinkie-ckpt-modal'), null);
    } finally { await close(); }
  }
});

test('子会话和只读角色会话不画键', async () => {
  for (const key of ['agent:main:subagent:abc', 'agent:main:persona:tutor', 'agent:main:persona-tutor']) {
    const {page, close} = await open({key});
    try { assert.deepEqual(await page.evaluate(()=>window.__readonlyCheckpointProbe),{key,buttons:0,view:null},key); } finally { await close(); }
  }
});

test('确认框：三组分开列、冲突默认不勾、提示命令改动可能不全、焦点在「算了」；「算了」与 Esc 都不调 restore', async () => {
  const {page, close} = await open();
  try {
    await clickKey(page);
    assert.deepEqual(await calls(page, 'pinkie.checkpoint.preview'), [{sessionKey: KEY, assistantEntryId: 'E-a2b'}]);
    const modal = await page.$eval('.pinkie-ckpt-modal', box => ({
      role: box.getAttribute('role'), label: document.getElementById(box.getAttribute('aria-labelledby'))?.textContent,
      body: box.querySelector('.laolao-modal__body').textContent,
      groups: [...box.querySelectorAll('.pinkie-ckpt-group')].map(g => [g.querySelector('h4').textContent,
        ...[...g.querySelectorAll('.pinkie-ckpt-file')].map(li => `${li.querySelector('code').textContent}|${li.querySelector('.pinkie-ckpt-file__note').textContent}`)]),
      checked: [...box.querySelectorAll('input[type=checkbox]')].map(i => i.checked),
      note: box.querySelector('.pinkie-ckpt-note')?.textContent,
      buttons: [...box.querySelectorAll('.laolao-modal__buttons button')].map(b => b.textContent.trim()),
      focus: document.activeElement.textContent.trim()}));
    assert.deepEqual(modal, {role: 'alertdialog', label: '回到第 2 轮之前',
      body: '第 2 轮和之后的对话会撤掉；这几轮里改过的文件会还原。',
      groups: [['会还原', 'notes/a.txt|改回原样', 'new.txt|删掉（这几轮新建的）'],
        ['之后被别处改过（勾上才覆盖）', 'shared/b.txt|改回原样'], ['还原不了', 'big.bin|太大没存']],
      checked: [false], note: '第 2 轮用命令改过的文件可能没有全列出来', buttons: ['算了', '回到这一轮之前'], focus: '算了'});
    await page.keyboard.press('Escape');
    assert.equal(await page.$('.pinkie-ckpt-modal'), null);
    await clickKey(page);
    await page.click('.pinkie-ckpt-modal .laolao-modal__btn:not(.laolao-modal__btn--danger)');
    assert.equal(await page.$('.pinkie-ckpt-modal'), null);
    await flush(page);
    assert.deepEqual(await calls(page, 'pinkie.checkpoint.restore'), []);
    assert.equal(await page.$eval('textarea', t => t.value), '');
  } finally { await close(); }
});

test('确认框键盘：Tab / Shift+Tab 在勾选框和两个键之间循环，不出框', async () => {
  const {page, close} = await open();
  try {
    await clickKey(page);
    const at = () => page.evaluate(() => document.activeElement.type === 'checkbox' ? 'pick' : document.activeElement.textContent.trim());
    const seen = [await at()];
    for (let i = 0; i < 3; i++) { await page.keyboard.press(TAB); seen.push(await at()); }
    assert.deepEqual(seen, ['算了', '回到这一轮之前', 'pick', '算了']);
    await page.keyboard.press(SHIFT_TAB);
    assert.equal(await at(), 'pick');
  } finally { await close(); }
});

test('确认后才调 restore：带 __openclaw.id 和勾上的冲突文件；成功后重拉记录、回填那句话、提示还原了几个文件', async () => {
  const {page, close} = await open();
  try {
    await clickKey(page);
    await page.check('.pinkie-ckpt-modal input[type=checkbox]');
    await page.click('.pinkie-ckpt-modal .laolao-modal__btn--danger');
    await page.waitForSelector('.pinkie-ckpt-modal', {state: 'detached'});
    assert.deepEqual(await calls(page, 'pinkie.checkpoint.restore'), [{sessionKey: KEY, assistantEntryId: 'E-a2b', overwrite: ['shared/b.txt']}]);
    assert.deepEqual(await calls(page, 'chat.history'), [{sessionKey: KEY, limit: 200}]);
    await page.waitForFunction(() => document.activeElement?.tagName === 'TEXTAREA');
    assert.deepEqual(await page.evaluate(() => {
      const pane = document.querySelector('openclaw-chat-pane');
      return {draft: pane.state.chatMessage, value: pane.querySelector('textarea').value, count: pane.state.chatMessages.length};
    }), {draft: '第二句', value: '第二句', count: 2});
    await page.waitForSelector('.pinkie-ckpt-toast[data-show],.laolao-toast--show');
    assert.equal(await page.$eval('.pinkie-ckpt-toast[data-show],.laolao-toast--show', n => n.textContent), '已回到第 2 轮之前，还原了 2 个文件');
  } finally { await close(); }
});

test('失败时框里写原因、对话不变，可以再点；Esc 关掉后不再调 restore', async () => {
  const {page, close} = await open({restore: {ok: false, error: '会话正在被写入，请稍后再试'}});
  try {
    await clickKey(page);
    await page.click('.pinkie-ckpt-modal .laolao-modal__btn--danger');
    await page.waitForFunction(() => !document.querySelector('.pinkie-ckpt-modal .laolao-modal__error').hidden);
    assert.equal(await page.$eval('.pinkie-ckpt-modal .laolao-modal__error', n => n.textContent), '会话正在被写入，请稍后再试');
    assert.equal(await page.$eval('.pinkie-ckpt-modal .laolao-modal__btn--danger', b => b.disabled), false);
    assert.deepEqual(await calls(page, 'chat.history'), []);
    assert.equal(await page.evaluate(() => document.querySelector('openclaw-chat-pane').state.chatMessages.length), HISTORY.length);
    assert.equal(await page.$eval('textarea', t => t.value), '');
    await page.evaluate(() => { window.__resp['pinkie.checkpoint.restore'] = {ok: false}; });
    await page.click('.pinkie-ckpt-modal .laolao-modal__btn--danger');
    await page.waitForFunction(() => document.querySelector('.pinkie-ckpt-modal .laolao-modal__error').textContent === '没回退成功，请稍后再试');
    await page.keyboard.press('Escape');
    assert.equal(await page.$('.pinkie-ckpt-modal'), null);
    assert.equal((await calls(page, 'pinkie.checkpoint.restore')).length, 2);
  } finally { await close(); }
});

test('preview 失败或已在跑：只提示原因，不弹框', async () => {
  for (const [preview, text] of [[{ok: false, error: '这一轮的检查点已经不在了'}, '这一轮的检查点已经不在了'], [{...PREVIEW, running: true}, '先停下再回退']]) {
    const {page, close} = await open({preview});
    try {
      await page.hover('[data-message-id="msg:a1"]');
      await page.click('.chat-group:has([data-message-id="msg:a1"]) .pinkie-ckpt__btn');
      await page.waitForSelector('.pinkie-ckpt-toast[data-show],.laolao-toast--show');
      assert.equal(await page.$eval('.pinkie-ckpt-toast[data-show],.laolao-toast--show', n => n.textContent), text);
      assert.equal(await page.$('.pinkie-ckpt-modal'), null);
      assert.deepEqual(await calls(page, 'pinkie.checkpoint.restore'), []);
    } finally { await close(); }
  }
});

test('键在回答下方操作栏，不压任何正文', async () => {
  const {page, close} = await open();
  try {
    await page.hover('[data-message-id="msg:a2b"]');
    const hits = await page.evaluate(() => {
      const k = document.querySelector('.pinkie-ckpt[data-entry-id="E-a2b"]').getBoundingClientRect();
      return [...document.querySelectorAll('.chat-text')].filter(t => {
        const r = t.getBoundingClientRect();
        return Math.min(k.bottom, r.bottom) > Math.max(k.top, r.top) && Math.min(k.right, r.right) > Math.max(k.left, r.left);
      }).map(t => t.textContent);
    });
    assert.deepEqual(hits, []);
  } finally { await close(); }
});

test('确认框：路径不吃全局 code 黄底，备注用实色、不靠 opacity', async () => {
  const {page, close} = await open({css: 'code { background: #fff3a0; }'});
  try {
    await clickKey(page);
    const got = await page.$eval('.pinkie-ckpt-modal .pinkie-ckpt-file', li => {
      const path = getComputedStyle(li.querySelector('.pinkie-ckpt-file__path'));
      const note = getComputedStyle(li.querySelector('.pinkie-ckpt-file__note'));
      return {pathBg: path.backgroundColor, radius: path.borderTopLeftRadius, noteColor: note.color, noteOpacity: note.opacity};
    });
    assert.deepEqual(got, {pathBg: 'rgba(96, 50, 73, 0.06)', radius: '5px', noteColor: 'rgb(118, 80, 100)', noteOpacity: '1'});
  } finally { await close(); }
});

const lin = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
const lum = hex => { const n = parseInt(hex.slice(1), 16); return 0.2126 * lin(n >> 16) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255); };
const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
const mix = (a, b, t) => '#' + [1, 3, 5].map(i => Math.round(t * parseInt(a.slice(i, i + 2), 16) + (1 - t) * parseInt(b.slice(i, i + 2), 16)).toString(16).padStart(2, '0')).join('');
test('备注日间 / 夜间都 ≥4.5:1；反例：旧写法 #603249 × opacity .72 在日间弹窗底上不到 4.5', async () => {
  const css=await controlStyles('.pinkie-ckpt-file__note');
  const noteInk = dark => {
    const rules=[...css.matchAll(/([^{}]*\.pinkie-ckpt-modal \.pinkie-ckpt-file__note[^{}]*)\{([^}]*)\}/g)];
    for(const r of rules)assert.doesNotMatch(r[2], /opacity:/);
    const rule=rules.find(r=>r[1].includes('data-pinkie-night')===dark&&/color:#[0-9a-f]{6}/i.test(r[2]));
    assert.ok(rule, 'native note ink');
    assert.doesNotMatch(rule[2], /opacity:/);
    return rule[2].match(/color:(#[0-9a-f]{6})/i)[1];
  };
  const day=noteInk(false),night=noteInk(true);
  for(const bg of ['#fae2ef','#f3d6e5'])assert.ok(ratio(day,bg)>=4.5);
  assert.ok(ratio(night,'#2a2027')>=4.5);
  assert.ok(ratio(mix('#603249','#fae2ef',0.72),'#fae2ef')<4.5);
});
