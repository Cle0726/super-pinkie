const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const nativeUi = import('./helpers/native-queue-steer-real.mjs');
test.after(async () => (await nativeUi).closeQueueSteerUi());

const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Test the actual native class instantiated by the deployed chat pane.
function loadQueueSteer(options = {}) {
  const owner = document.querySelector('openclaw-chat-pane').queueSteer.controller;
  const recoveryCalls = [];
  const notices = [];
  const api = new owner.constructor({
    notify: message => notices.push(message),
    onQueueRecovery: {
      async recover(...args) { recoveryCalls.push(args); return true; },
      ...(options.pruneDelivered ? {pruneDelivered: options.pruneDelivered} : {}),
    },
  });
  const listeners = {
    click: [event => api.handleClick(event)],
    keydown: [event => api.handleKeydown(event)],
  };
  if (options.panes) {
    const query = document.querySelectorAll;
    const sync = api.syncQueueControls.bind(api);
    api.syncQueueControls = () => {
      document.querySelectorAll = function(selector) {
        return selector === 'openclaw-chat-pane' ? options.panes : query.call(this, selector);
      };
      try { return sync(); } finally { document.querySelectorAll = query; }
    };
  }
  return {api,recoveryCalls,notices,listeners,document};
}

function queuePane(queue, {runId = 'run-live'} = {}) {
  const pane = {
    dataset: {},
    querySelectorAll() { return []; },
    requestUpdate() {},
    querySelector() { return null; },
    state: {
      chatRunId: runId,
      chatSending: false,
      chatQueue: queue.map((item) => ({...item})),
      connected: true,
      requestUpdate() {},
    },
  };
  return pane;
}

// Browser-side assertions cover the original fixture conditions; the actual
// controller is taken from the installed native pane, never copied.
function browserAssert() {
  const same = (a,b) => Object.is(a,b) || (
    a !== null && b !== null && typeof a === 'object' && typeof b === 'object' &&
    Array.isArray(a) === Array.isArray(b) && Object.keys(a).length === Object.keys(b).length &&
    Object.keys(a).every(k => Object.hasOwn(b,k) && same(a[k],b[k]))
  );
  const fail = (message,actual,expected) => { throw new Error((message||'assertion')+'; actual='+String(actual)+' expected='+String(expected)); };
  return {
    equal(a,b,m) {if(!Object.is(a,b))fail(m,a,b);},
    deepEqual(a,b,m) {if(!same(a,b))fail(m,JSON.stringify(a),JSON.stringify(b));},
    ok(value,m) {if(!value)fail(m,value,true);},
    match(value,re,m) {if(!re.test(value))fail(m,value,re);},
  };
}
function browserCase(name,fn) {
  test(name,async()=>{
    const {withNativeQueueSteer}=await nativeUi;
    await withNativeQueueSteer(async page=>{
      await page.evaluate(({load,make,assertions,body})=>{
        const run=Function('return async function() { const loadQueueSteer = '+load+'; const queuePane = '+make+'; const assert = ('+assertions+')(); const sleep = ms => new Promise(resolve=>setTimeout(resolve,ms)); await ('+body+')(); }')();
        return run();
      },{load:loadQueueSteer.toString(),make:queuePane.toString(),assertions:browserAssert.toString(),body:fn.toString()});
    });
  });
}
browserCase('default busy steering resolves the native queue method from pane.state', async () => {
  const {api, recoveryCalls} = loadQueueSteer();
  const pane = queuePane([{id: 'q1', text: '改成用 X 方法'}]);
  const calls = [];
  pane.state.steerQueuedChatMessage = async function(id) {
    calls.push({id, owner: this});
    this.chatQueue = this.chatQueue.map((item) => item.id === id
      ? {...item, kind: 'steered', pendingRunId: this.chatRunId}
      : item);
  };

  assert.equal(typeof pane.steerQueuedChatMessage, 'undefined');
  assert.equal(typeof api.nativeQueueMethod(pane, 'steerQueuedChatMessage'), 'function');
  assert.equal((await api.steerQueued(pane, 'q1', {automatic: true})).state, 'steered');
  assert.deepEqual(calls.map(({id, owner}) => ({id, ownsState: owner === pane.state})),
    [{id: 'q1', ownsState: true}]);
  assert.equal(pane.state.chatQueue[0].kind, 'steered');
  assert.equal(pane.state.chatQueue[0].pendingRunId, 'run-live');
  assert.deepEqual(recoveryCalls, []);
});

browserCase('a race-lost steer retains an unconfirmed card without automatically resending', async () => {
  const {api, recoveryCalls, notices} = loadQueueSteer();
  const pane = queuePane([{id: 'q2', text: '这条不能丢'}]);
  pane.state.steerQueuedChatMessage = async function() {
    // Native terminal cleanup can consume the steered card before its timeout
    // acknowledgement returns. That is the real lost-card regression.
    this.chatQueue = [];
  };

  assert.equal((await api.steerQueued(pane, 'q2', {automatic: true})).state, 'unconfirmed');
  const normalized = pane.state.chatQueue[0];
  assert.equal(pane.state.chatQueue.length, 1);
  assert.equal(normalized.id, 'q2');
  assert.equal(normalized.text, '这条不能丢');
  assert.equal(normalized.kind, 'queued');
  assert.equal(normalized.pendingRunId, undefined);
  assert.equal(normalized.sendState, 'unconfirmed');
  assert.match(normalized.sendError, /送达未确认/);
  assert.deepEqual(recoveryCalls, []);
  assert.deepEqual(notices, ['追加的送达状态还未确认，原文已保留，请勿重复发送。']);
});

test('a newly created native busy queue item is steered once, while a missing run stays queued', async () => {
  const {withNativeQueueSteer,closeQueueSteerUi}=await nativeUi;
  try {
    await withNativeQueueSteer(async page=>{
      await page.clock.install({time:new Date('2026-01-01T00:00:00Z')});
      await page.clock.pauseAt(new Date('2026-01-01T00:00:01Z'));
      await page.evaluate(()=>{
        const owner=document.querySelector('openclaw-chat-pane').queueSteer.controller;
        const recoveryCalls=[],notices=[],calls=[];
        const api=new owner.constructor({notify:m=>notices.push(m),onQueueRecovery:{async recover(pane,reason){recoveryCalls.push({owner:pane===window.__queueTiming.pane,reason});return true;}}});
        const pane={isConnected:true,dataset:{},requestUpdate(){},querySelector(){return null;},querySelectorAll(){return [];},state:{chatRunId:'run-live',chatSending:false,chatQueue:[],connected:true,requestUpdate(){}}};
        pane.state.steerQueuedChatMessage=async function(id){
          calls.push(id);
          this.chatQueue=this.chatQueue.map(item=>item.id===id?{...item,kind:'steered',pendingRunId:this.chatRunId}:item);
        };
        window.__queueTiming={api,pane,calls,recoveryCalls,notices};
        api.scheduleDefaultSteer(pane,'刚输入的追加消息');
        setTimeout(()=>{pane.state.chatQueue=[{id:'q3',text:'刚输入的追加消息'}];},0);
      });
      await page.clock.runFor(1);
      const get=()=>page.evaluate(()=>({id:window.__queueTiming.pane.state.chatQueue[0].id,kind:window.__queueTiming.pane.state.chatQueue[0].kind,calls:window.__queueTiming.calls}));
      assert.deepEqual(await get(),{id:'q3',kind:undefined,calls:[]});
      await page.clock.runFor(69);
      assert.deepEqual(await get(),{id:'q3',kind:'steered',calls:['q3']});
      await page.clock.runFor(750);
      assert.deepEqual(await get(),{id:'q3',kind:'steered',calls:['q3']});
      const result=await page.evaluate(async()=>{
        const {api,pane,calls,recoveryCalls,notices}=window.__queueTiming;
        pane.state.chatRunId=null;pane.state.chatQueue=[{id:'q4',text:'没有跟踪 run 也别丢'}];
        const outcome=await api.steerQueued(pane,'q4',{automatic:true});
        return {outcome,calls,recoveryCalls,notices};
      });
      assert.deepEqual(result.outcome,{state:'queued'});
      assert.deepEqual(result.calls,['q3']);
      assert.deepEqual(result.recoveryCalls,[{owner:true,reason:'no-tracked-run'}]);
      assert.ok(result.notices.includes('这轮结束后发送。'));
    });
  } finally {
    // The deterministic browser clock is scoped to this fixture only.
    await closeQueueSteerUi();
  }
});

browserCase('a failed fallback keeps one recoverable card instead of duplicating text into the composer', async () => {
  const {api, notices} = loadQueueSteer({flushFallback: true});
  const pane = queuePane([{id: 'q5', text: '原文不能丢'}], {runId: null});
  pane.state.connected = false;
  const input = {value: '', dispatchEvent() { this.inputEvents = (this.inputEvents || 0) + 1; }};
  pane.querySelector = (selector) => selector.includes('textarea') ? input : null;

  assert.equal((await api.steerQueued(pane, 'q5', {automatic: true})).state, 'queued');
  await sleep(510);
  assert.equal(input.value, '');
  assert.equal(input.inputEvents || 0, 0);
  assert.equal(pane.state.chatQueue[0].text, '原文不能丢');
  assert.ok(notices.includes('暂时没能确认送达，原文已保留在消息卡片里。'));

  input.value = '先生正在写的新内容';
  pane.state.chatQueue = [{id: 'q6', text: '保留在卡片里的旧内容'}];
  assert.equal((await api.steerQueued(pane, 'q6', {automatic: true})).state, 'queued');
  await sleep(510);
  assert.equal(input.value, '先生正在写的新内容');
  assert.equal(pane.state.chatQueue[0].text, '保留在卡片里的旧内容');
  assert.ok(notices.includes('暂时没能确认送达，原文已保留在消息卡片里。'));
});

browserCase('a durable steer receipt removes its card while the original run is still active', async () => {
  const pane = queuePane([{id: 'ack', text: '追加内容'}]);
  let sends = 0, prunes = 0;
  const {api, notices} = loadQueueSteer({pruneDelivered: async (owner) => {
    prunes += 1;
    assert.equal(owner.state.chatRunId, 'run-live');
    owner.state.chatQueue = [];
    return ['ack'];
  }});
  pane.state.steerQueuedChatMessage = async function(id) {
    sends += 1;
    this.chatQueue = [{...this.chatQueue[0], kind: 'steered', pendingRunId: this.chatRunId}];
  };
  assert.equal((await api.steerQueued(pane, 'ack')).state, 'delivered');
  assert.equal(pane.state.chatQueue.length, 0);
  assert.equal(sends, 1);
  assert.equal(prunes, 1);
  assert.ok(notices.includes('已追加到当前任务。'));
});

browserCase('an accepted native result never recreates a card that native already removed', async () => {
  const {api, recoveryCalls} = loadQueueSteer();
  const pane = queuePane([{id: 'already', text: '已送达'}]);
  pane.state.steerQueuedChatMessage = async function() {
    this.chatQueue = [];
    return {status: 'accepted'};
  };
  assert.equal((await api.steerQueued(pane, 'already')).state, 'delivered');
  assert.equal(pane.state.chatQueue.length, 0);
  assert.deepEqual(recoveryCalls, []);
});

browserCase('double invocation shares one native steer and cannot requeue an accepted item', async () => {
  const {api} = loadQueueSteer();
  const pane = queuePane([{id: 'once', text: '只追加一次'}]);
  let calls = 0, accept;
  pane.state.steerQueuedChatMessage = async function() {
    calls += 1;
    await new Promise((resolve) => { accept = resolve; });
    this.chatQueue = [{...this.chatQueue[0], kind: 'steered', pendingRunId: this.chatRunId}];
  };
  const a = api.steerQueued(pane, 'once');
  const b = api.steerQueued(pane, 'once');
  assert.equal(a, b);
  accept();
  await a;
  assert.equal(calls, 1);
  assert.equal(api.makeQueuedAgain(pane, 'once'), null);
  assert.equal(pane.state.chatQueue[0].kind, 'steered');
});

browserCase('an uncertain receipt cannot be converted into an automatic retry', () => {
  const {api} = loadQueueSteer();
  const pane = queuePane([{id: 'unknown', text: '不要重复', sendState: 'unconfirmed'}]);
  assert.equal(api.makeQueuedAgain(pane, 'unknown'), null);
  assert.equal(pane.state.chatQueue[0].sendState, 'unconfirmed');
});

browserCase('a late steer acknowledgement cannot recreate its card in a different session', async () => {
  const {api} = loadQueueSteer();
  const pane = queuePane([{id: 'old', text: '旧会话消息'}]);
  pane.state.sessionKey = 'old-session';
  let finish;
  pane.state.steerQueuedChatMessage = async () => new Promise((resolve) => { finish = resolve; });
  const pending = api.steerQueued(pane, 'old');
  pane.state.sessionKey = 'new-session';
  pane.state.chatQueue = [{id: 'new', text: '新会话消息'}];
  finish();
  assert.equal((await pending).state, 'superseded');
  assert.deepEqual(pane.state.chatQueue.map((item) => item.id), ['new']);
});

browserCase('an accepted receipt with a retained card cannot requeue the instruction', async () => {
  const {api, recoveryCalls} = loadQueueSteer();
  const pane = queuePane([{id: 'accepted', text: '已接受但尚未落盘'}]);
  pane.state.steerQueuedChatMessage = async () => ({status: 'accepted'});
  assert.equal((await api.steerQueued(pane, 'accepted')).state, 'steered');
  assert.equal(pane.state.chatQueue[0].kind, 'steered');
  assert.equal(pane.state.chatQueue[0].sendState, 'unconfirmed');
  assert.deepEqual(recoveryCalls, []);
});

browserCase('native outbox submissions retain their identity and sending state after a void return', async () => {
  const {api, recoveryCalls} = loadQueueSteer();
  const pane = queuePane([{id: 'outbox', text: '原生发件箱'}]);
  pane.state.steerQueuedChatMessage = async function() {
    this.chatQueue = [{...this.chatQueue[0], queueMode: 'steer', sendState: 'sending', sendRunId: 'native-run'}];
  };
  await api.steerQueued(pane, 'outbox');
  assert.equal(pane.state.chatQueue[0].sendState, 'sending');
  assert.equal(pane.state.chatQueue[0].sendRunId, 'native-run');
  assert.equal(api.makeQueuedAgain(pane, 'outbox'), null);
  assert.deepEqual(recoveryCalls, []);
});

browserCase('a thrown timeout with the card still present is held without a second send', async () => {
  const {api, recoveryCalls} = loadQueueSteer();
  const pane = queuePane([{id: 'timeout', text: '超时不代表未送达'}]);
  pane.state.steerQueuedChatMessage = async () => { throw new Error('timeout'); };
  assert.equal((await api.steerQueued(pane, 'timeout')).state, 'unconfirmed');
  assert.equal(pane.state.chatQueue.length, 1);
  assert.equal(pane.state.chatQueue[0].sendState, 'unconfirmed');
  assert.deepEqual(recoveryCalls, []);
});

browserCase('a stale queue item belonging to another session is never steered', async () => {
  const {api} = loadQueueSteer();
  const pane = queuePane([{id: 'foreign', text: '旧会话', sessionKey: 'other'}]);
  pane.state.sessionKey = 'current';
  let calls = 0;
  pane.state.steerQueuedChatMessage = async () => { calls += 1; };
  assert.equal((await api.steerQueued(pane, 'foreign')).state, 'gone');
  assert.equal(calls, 0);
});

browserCase('a native submission already in progress is not steered a second time', async () => {
  const {api, recoveryCalls} = loadQueueSteer();
  const pane = queuePane([{id:'in-progress',text:'已提交',queueMode:'steer',sendRunId:'native-run',sendState:'submitting'}]);
  let calls = 0;
  pane.state.steerQueuedChatMessage = async () => { calls += 1; };
  assert.equal((await api.steerQueued(pane,'in-progress')).state, 'unconfirmed');
  assert.equal(calls, 0);
  assert.equal(pane.state.chatQueue[0].sendState,'submitting');
  assert.deepEqual(recoveryCalls, []);
});

browserCase('a busy native queue item with only a reserved run id is steered once', async () => {
  for (const mode of ['learning', 'unrestricted', 'metre']) { // metre：hy4flash-free 走查里第二句一直挂在排队里
    const {api} = loadQueueSteer();
    const sessionKey = `agent:${mode}:test`;
    const pane = queuePane([{id:'reserved',text:'新要求',sessionKey,sendAttempts:0,sendRunId:'reserved-id',sendSubmittedAtMs:123}]);
    pane.state.sessionKey=sessionKey;
    let calls=0;
    pane.state.steerQueuedChatMessage=async function(id){calls++;this.chatQueue=this.chatQueue.map(x=>x.id===id?{...x,kind:'steered',pendingRunId:this.chatRunId}:x)};
    assert.equal((await api.steerQueued(pane,'reserved')).state,'steered',mode);
    assert.equal(calls,1,mode);
    assert.equal(pane.state.chatQueue[0].sendRunId,'reserved-id');
    assert.equal((await api.steerQueued(pane,'reserved')).state,'unconfirmed',mode);
    assert.equal(calls,1,'a reserved ID must not be sent again after acceptance');
  }
});

browserCase('queue presentation follows the native stable item ID instead of a filtered array index', () => {
  const pane = queuePane([
    {id:'submitting', text:'处理中', sendState:'submitting'},
    {id:'waiting', text:'待发送'},
  ]);
  const row = document.createElement('div');
  row.className = 'chat-queue__item';
  row.setAttribute('data-chat-queue-item','waiting');
  pane.querySelectorAll = selector => selector === '.chat-queue__item' ? [row] : [];
  const {api} = loadQueueSteer({panes:[pane]});
  api.syncQueueControls();
  assert.equal(row.dataset.pinkieQueueId, 'waiting');
  assert.equal(row.dataset.pinkieQueueLabel, '结束后发送');
});

browserCase('clicking .chat-queue__steer in Pinkie unrestricted delegates with prune and disconnect protection', async () => {
  const pane = queuePane([{id: 'q-manual', text: '排队转立即追加', sessionKey: 'agent:unrestricted:test', sendRunId: 'reserved-manual', sendAttempts: 0}]);
  pane.state.sessionKey = 'agent:unrestricted:test';
  let prunes = 0, steerCalls = 0;
  const {api, listeners, notices} = loadQueueSteer({
    panes: [pane],
    pruneDelivered: async (owner) => {
      prunes += 1;
      owner.state.chatQueue = [];
      return ['q-manual'];
    },
  });
  pane.state.steerQueuedChatMessage = async function(id) {
    steerCalls += 1;
    this.chatQueue = this.chatQueue.map((item) => item.id === id ? {...item, kind: 'steered', pendingRunId: this.chatRunId} : item);
  };
  const row = {
    dataset: {pinkieQueueId: 'q-manual'},
    getAttribute(name) { return name === 'data-chat-queue-item' ? 'q-manual' : null; },
    matches(sel) { return sel === '.chat-queue__item'; },
  };
  const btn = {
    disabled: false,
    hasAttribute() { return false; },
    matches(sel) { return sel === '.chat-queue__steer'; },
    closest(sel) { return sel === '.chat-queue__item' ? row : null; },
  };
  pane.tagName = 'OPENCLAW-CHAT-PANE';
  let prevented = false, stopped = false;
  for (const fn of listeners.click || []) {
    fn({
      target: btn,
      composedPath: () => [btn, row, pane],
      preventDefault() { prevented = true; },
      stopPropagation() { stopped = true; },
      stopImmediatePropagation() { stopped = true; },
    });
  }
  await sleep(20);
  assert.equal(prevented, true);
  assert.equal(stopped, true);
  assert.equal(steerCalls, 1);
  assert.equal(prunes, 1);
  assert.equal(pane.state.chatQueue.length, 0);
  assert.ok(notices.includes('已追加到当前任务。'));
});

browserCase('followUpMode toggles between steer and queue while busy and resets when idle', async () => {
  const pane = queuePane([], {runId: 'run-live'});
  pane.dataset = {};
  pane.state.sessionKey = 'agent:learning:test';
  const sendBtn = {
    disabled: false,
    hasAttribute() { return false; },
    matches(sel) { return sel === '.chat-send-btn'; },
    classList: {
      set: new Set(['chat-send-btn']),
      contains(name) { return this.set.has(name); },
      toggle(name, force) {
        const on = force === undefined ? !this.set.has(name) : Boolean(force);
        if (on) this.set.add(name); else this.set.delete(name);
        return on;
      },
    },
  };
  const actions = {
    children: [],
    querySelector(sel) { return sel === '.laolao-followup-mode-btn' ? this.children[0] || null : null; },
    append(child) { this.children.push(child); },
  };
  pane.querySelector = (sel) => sel === '.agent-chat__composer-actions' ? actions : null;
  pane.querySelectorAll = (sel) => sel === '.chat-send-btn' ? [sendBtn] : [];
  const {api, listeners, notices} = loadQueueSteer({panes: [pane]});
  assert.equal(api.getFollowUpMode(pane), 'steer');
  assert.equal(api.toggleFollowUpMode(pane), 'queue');
  assert.equal(api.getFollowUpMode(pane), 'queue');
  assert.equal(sendBtn.classList.contains('chat-send-btn--queue'), true);
  assert.equal(actions.children.length, 1);
  assert.equal(actions.children[0].dataset.pinkieFollowupLabel, '结束后发');
  assert.ok(notices.includes('已切换为本轮结束后发送。'));

  // While in queue mode, pressing Enter does not schedule an automatic steer.
  let steered = 0;
  pane.state.steerQueuedChatMessage = async () => { steered += 1; };
  const input = {value: '本轮结束后发', matches(sel) { return sel === '.agent-chat__composer-combobox textarea'; }};
  pane.tagName = 'OPENCLAW-CHAT-PANE';
  for (const fn of listeners.keydown || []) {
    fn({key: 'Enter', shiftKey: false, isComposing: false, altKey: false, composedPath: () => [input, pane]});
  }
  pane.state.chatQueue = [{id: 'q-after', text: '本轮结束后发', sessionKey: 'agent:learning:test'}];
  await sleep(60);
  assert.equal(steered, 0);

  // When the run finishes, syncQueueControls resets followUpMode to steer and removes chat-send-btn--queue.
  pane.state.chatRunId = null;
  api.syncQueueControls();
  assert.equal(api.getFollowUpMode(pane), 'steer');
  assert.equal(sendBtn.classList.contains('chat-send-btn--queue'), false);
});

test('classic immediate follow-up aborts the old run and retries exactly the chosen queue item after terminal',async()=>{
  const {withNativeQueueSteer}=await nativeUi;
  await withNativeQueueSteer(async page=>{
    const proof=await page.evaluate(()=>{
      const pane=document.querySelector('openclaw-chat-pane'),st=pane.state;
      const calls=window.__queueNativeCalls=[];
      window.__queueNativeLogStart=window.__fake.log.length;
      window.__fake.state.activeRuns.add('synthetic-active');
      window.__fake.setTransport({autoCompleteNormal:false});
      st.connected=true;st.chatRunId='synthetic-active';st.chatStream='synthetic running';
      const chosen={id:'q-native',text:'synthetic queued draft',sessionKey:st.sessionKey,attachments:[{id:'synthetic-attachment',type:'image',dataUrl:'data:image/png;base64,eA=='}]};
      const other={id:'q-other',text:'other queued draft',sessionKey:st.sessionKey};
      st.chatQueue=[other,chosen];
      window.__queueNativeChosen=chosen;
      window.__queueNativeOther=other;
      st.steerQueuedChatMessage=async function(id){calls.push(['steer',id,this===st]);return {status:'accepted'};};
      st.handleAbortChat=async function(options){calls.push(['abort',this===st,options?.preserveDraft,st.chatRunId,st.chatQueue[0]===chosen]);};
      st.retryQueuedChatMessage=async function(id){
        const item=st.chatQueue.find(entry=>entry.id===id);
        calls.push(['retry',id,this===st,st.chatRunId,!!st.chatStream,item===chosen,item?.sessionKey===st.sessionKey,item?.attachments===chosen.attachments]);
        st.chatQueue=st.chatQueue.filter(entry=>entry!==item);
        pane.requestUpdate();
      };
      window.__laolaoQueueRecovery={pruneDelivered:async()=>[]};
      pane.requestUpdate();
      return {legacy:!!window.__laolaoQueueSteer};
    });
    assert.equal(proof.legacy,false);
    const row=page.locator('.chat-queue__item').filter({hasText:'synthetic queued draft'});
    const otherRow=page.locator('.chat-queue__item').filter({hasText:'other queued draft'});
    await row.waitFor({timeout:5000});
    // Retain the Lit binding check. The selected row is intentionally hidden while
    // it interrupts the run; its unaffected sibling must retain its own binding.
    const originalBinding=await row.evaluate(el=>{const label=el.querySelector('.chat-queue__text');return {text:label.textContent,markers:[...label.childNodes].filter(n=>n.nodeType===8).length};});
    assert.match(originalBinding.text,/synthetic queued draft/);
    assert.ok(originalBinding.markers>0,'real Lit binding must be present');
    const siblingBinding=await otherRow.evaluate(el=>{const label=el.querySelector('.chat-queue__text');const nodes=[...label.childNodes];window.__queueNativeBinding={label,nodes};return {text:label.textContent,markers:nodes.filter(n=>n.nodeType===8).length};});
    assert.ok(siblingBinding.markers>0,'other Lit binding must be present');
    await row.locator('.chat-queue__steer').click({timeout:5000});
    await page.waitForFunction(()=>window.__queueNativeCalls.length>0,null,{timeout:5000});
    const result=await page.evaluate(()=>({calls:window.__queueNativeCalls,run:document.querySelector('openclaw-chat-pane').state.chatRunId,parallel:window.__fake.log.slice(window.__queueNativeLogStart).filter(e=>['steer-request','normal-send','chat-send-error'].includes(e.kind)).length}));
    // #468/#1669: immediate follow-up cancels the original turn, not a same-run steer.
    assert.deepEqual(result,{calls:[['abort',true,true,'synthetic-active',true]],run:'synthetic-active',parallel:0});
    await row.waitFor({state:'detached'});
    await page.evaluate(()=>{const pane=document.querySelector('openclaw-chat-pane'),st=pane.state;st.chatRunId=null;st.chatStream=null;st.chatSending=false;window.__fake.state.activeRuns.delete('synthetic-active');pane.requestUpdate();});
    await page.waitForFunction(()=>window.__queueNativeCalls.some(call=>call[0]==='retry'),null,{timeout:5000});
    await page.waitForFunction(()=>document.querySelector('openclaw-chat-pane').queueSteer.diagnostics().pendingInterrupts===0,null,{timeout:5000});
    const final=await page.evaluate(()=>{const st=document.querySelector('openclaw-chat-pane').state;return {calls:window.__queueNativeCalls,queue:st.chatQueue.map(item=>item.id),otherRetained:st.chatQueue[0]===window.__queueNativeOther,parallel:window.__fake.log.slice(window.__queueNativeLogStart).filter(e=>['steer-request','normal-send','chat-send-error'].includes(e.kind)).length};});
    assert.deepEqual(final,{calls:[['abort',true,true,'synthetic-active',true],['retry','q-native',true,null,false,true,true,true]],queue:['q-other'],otherRetained:true,parallel:0});
    const binding=await page.evaluate(()=>{const {label,nodes}=window.__queueNativeBinding;return {connected:label.isConnected,retained:nodes.every(n=>n.parentNode===label),text:label.textContent};});
    assert.deepEqual(binding,{connected:true,retained:true,text:siblingBinding.text});
  });
});
