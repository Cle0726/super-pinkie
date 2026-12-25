// S6 数据层、原生侧栏胶囊与两种皮的接线：真实编译后的 Controller 和 Lit DOM，
// 只替换网关、时钟与 Metre 槽位；生产的排序、渲染、请求节流和交互不替换。
import {nativeBoardTest} from './helpers/native-session-board-data.mjs';
import {test as staticTest} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

async function fixture(t,{mode='chat',running=2,native={}}={}){
  const sidebar=document.createElement('openclaw-app-sidebar');
  const Controller=sidebar.sessionBoard.constructor;
  let clock=Date.UTC(2026,10,26,12,0,0);
  const calls=[],opened=[],filled=[],fakeNodes=[];
  const sessions=[
    ...Array.from({length:running},(_,i)=>({key:`agent:project:s${i}`,label:`会话 ${i}`,status:'running',hasActiveRun:true,updatedAt:clock})),
    {key:'agent:main:idle',label:'闲着',status:'done',updatedAt:clock-3_600_000},
  ];
  const gwRequest=async(method,params)=>{
    calls.push({method,params});
    if(method==='sessions.list')return {sessions};
    if(method==='sessions.usage')return {cost:0.25};
    return [];
  };
  const slot=document.createElement('div');
  document.body.append(slot);
  const host={isOpen:false,fill(slotName,node){filled.push({slot:slotName,node});slot.replaceChildren(node)}};
  const win=Object.assign(new EventTarget(),{__pinkieMetreBoard:host});
  const client={request:gwRequest};
  // Keep the controller's mode marker isolated from unrelated native boot
  // observers in the synthetic document. All actual DOM operations, layout,
  // event targets and elements still belong to the real browser document.
  const modeRoot=document.createElement('html');
  modeRoot.setAttribute('data-laolao-mode',mode);
  const doc=new Proxy(document,{get(target,key){
    if(key==='documentElement')return modeRoot;
    const value=Reflect.get(target,key,target);
    return typeof value==='function'?value.bind(target):value;
  }});
  const controller=new Controller({win,doc,now:()=>clock,getClient:()=>client,
    requestUpdate:()=>sidebar.requestUpdate(),openSession:key=>opened.push(key)});
  sidebar.sessionBoard=controller;
  // Other sidebar features may perform their own startup reads. The fixture
  // measures only the controller's dedicated client, as the old test did.
  sidebar.gatewayClient={request:async()=>({})};sidebar.collapsed=false;
  document.documentElement.setAttribute('data-laolao-mode',mode);
  document.body.append(sidebar);
  const tick=async()=>{for(let i=0;i<6;i++){await new Promise(r=>setTimeout(r,0));await sidebar.updateComplete;}};
  for(const [id,rect] of Object.entries(native)){
    const el=document.createElement('div');
    if(id==='topbar')el.className='topbar';else el.id=id;
    el.getBoundingClientRect=()=>rect;document.body.append(el);fakeNodes.push(el);
  }
  const dispose=()=>{controller.detach();sidebar.remove();slot.remove();fakeNodes.forEach(n=>n.remove());};
  t.after(dispose);
  controller.attach();await tick();
  return {calls,opened,filled,sidebar,controller,host,dispose,tick,board:controller.board,
    pill:()=>sidebar.querySelector('.pk-sb-pill[data-native]'),
    advance:ms=>{clock+=ms},
    fire:type=>win.dispatchEvent(new Event(type)),
    lists:()=>calls.filter(c=>c.method==='sessions.list').length,
    gateway:(event,payload)=>controller.handleGatewayEvent({event,payload}),
    lost:()=>{controller.handleConnection(true);controller.handleConnection(false)},
  };
}
const test=(name,run)=>nativeBoardTest(name,run,[fixture]);

staticTest('旧看板不再加载，原生数据与 UI 单所有者',()=>{
  const head=fs.readFileSync('ui/injections/laolao-head.fragment.html','utf8');
  const regions=JSON.parse(fs.readFileSync('ui/injections/regions.json','utf8'));
  assert.doesNotMatch(head,/laolao-session-board(?:-data)?\.js/);
  assert.ok(!regions.regions.some(r=>(r.files||[]).some(f=>/^laolao-session-board(?:-data)?\.js$/.test(f))));
});

test('原生数据实例就绪与侧栏胶囊：重复 attach 不产生第二所有者',async t=>{
  const p=await fixture(t);
  assert.deepEqual(window.boardReadyEvents,['pinkie:session-board-ready']);
  for(const board of [window.Pinkie.sessionBoard,p.board]){
    for(const fn of ['start','stop','view','subscribe','open','usage','refreshBadge'])assert.equal(typeof board[fn],'function',fn);
  }
  const pill=p.pill();
  assert.ok(pill!==null,'胶囊挂在会话控制区前面');
  assert.equal(pill.getAttribute('data-native'),'1');
  p.controller.attach();await p.tick();
  assert.equal(p.sidebar.querySelectorAll('.pk-sb-pill').length,1);
  assert.ok(p.pill()===pill);
  assert.equal(p.calls.length,0);
  assert.equal(typeof window.Pinkie.sessionBoardUi,'undefined','不装旧所有者');
});

test('看板关着：载入时一律不读；会话有变化后胶囊数字最多 5 秒读一次',async t=>{
  const p=await fixture(t);
  assert.equal(p.calls.length,0,'载入时不发请求');
  assert.equal(p.pill().hidden,true,'没读到之前 0 个在跑，不显示');
  p.fire('laolao:sessions-changed');await p.tick();
  assert.equal(p.lists(),1);
  assert.equal(p.pill().textContent.trim(),'在跑 2');
  assert.equal(p.pill().hidden,false);
  p.advance(2000);p.fire('laolao:sessions-changed');await p.tick();
  assert.equal(p.lists(),1,'5 秒内的变化不再读');
  p.advance(4000);p.fire('laolao:sessions-changed');await p.tick();
  assert.equal(p.lists(),2,'过了 5 秒再读');
});

test('Metre 总控台打开：数据层开始读，「全部会话」一栏画出数据层排好的行；关上就停，点行经原生桥跳过去',async t=>{
  const p=await fixture(t,{mode:'metre',running:3});
  p.host.isOpen=true;p.fire('pinkie:metre-board-open');await p.tick();
  const list=p.calls.find(c=>c.method==='sessions.list');
  assert.deepEqual(list.params,{limit:200,includeLastMessage:true});
  const last=p.filled.at(-1);assert.equal(last.slot,'all');
  for(let i=0;i<3;i++)assert.match(last.node.innerHTML,new RegExp(`agent:project:s${i}`));
  assert.doesNotMatch(last.node.innerHTML,/agent:main:idle/,'一小时前做完的不出现');
  assert.equal(p.pill().textContent.trim(),'在跑 3');
  p.host.isOpen=false;p.fire('pinkie:metre-board-closed');
  const before=p.lists();p.gateway('sessions.changed',{sessionKey:'agent:project:s0'});await p.tick();
  assert.equal(p.lists(),before,'关上后网关事件不触发读列表');
  p.board.open('agent:project:s1');
  assert.deepEqual(p.opened,['agent:project:s1']);
  assert.deepEqual(await p.board.usage('agent:project:s1'),{cost:0.25});
});

test('胶囊提示和数字同一来源：看板关着时写「N 个在跑」，侧栏缓存的提示也跟着改（mac1 #229 WebKit）',async t=>{
  const p=await fixture(t);
  p.fire('laolao:sessions-changed');await p.tick();
  const pill=p.pill();
  assert.equal(pill.textContent.trim(),'在跑 2');
  assert.equal(pill.title,'2 个在跑');
  pill.dataset.pinkieTooltip='都歇着呢';
  p.advance(6000);p.fire('laolao:sessions-changed');await p.tick();
  assert.equal(p.lists(),2,'两次权威列表读取');
  assert.ok(p.pill()===pill);
  assert.equal(pill.dataset.pinkieTooltip,'2 个在跑');
});

test('面板顶边让到桌面壳窗口键 / 顶栏下面，「收起」不被盖住；横向不重叠的不算（mac1 #229 WebKit 820 宽）',async t=>{
  const rect=(left,top,width,height)=>({left,top,width,height,right:left+width,bottom:top+height});
  for(const [native,top] of [[{},'12px'],[{'pinkie-native-window-controls':rect(300,7,120,27),'pinkie-native-drag-strip':rect(900,7,74,53)},'42px'],[{topbar:rect(0,0,1440,48)},'56px']]){
    const p=await fixture(t,{native});
    assert.equal(p.controller.open(),true);await p.tick();
    const panel=document.querySelector('.pk-sb-panel');
    // Same panel geometry as the original pure test's 8..468 fallback.
    panel.getBoundingClientRect=()=>rect(8,12,460,300);
    p.controller.layout(p.sidebar);
    assert.equal(panel.style.getPropertyValue('--pk-sb-top'),top);
    p.dispose();
  }
});

test('Metre unfold shows hidden sessions and folds again; other modes stay unchanged',async t=>{
  const p=await fixture(t,{mode:'metre',running:15});
  p.host.isOpen=true;p.fire('pinkie:metre-board-open');await p.tick();
  const latest=()=>p.filled.at(-1).node;
  const count=()=>latest().querySelectorAll('.pk-sb-row').length;
  const click=()=>latest().querySelector('[data-sb-fold]').click();
  assert.equal(count(),12);assert.ok(latest().querySelector('[data-sb-fold]')!==null);
  const calls=p.lists();click();
  assert.equal(count(),15,'expansion must recover data-layer hidden rows');
  assert.equal(latest().querySelector('[data-sb-fold]').getAttribute('aria-expanded'),'true');
  assert.match(latest().innerHTML,/agent:project:s14/);
  assert.equal(p.lists(),calls,'expanding uses cached data');
  assert.ok(document.activeElement===latest().querySelector('[data-sb-fold]'),'keyboard focus survives repaint');
  latest().querySelector('[data-sb-key="agent:project:s14"]').click();
  assert.deepEqual(p.opened,['agent:project:s14']);
  p.lost();await p.tick();
  assert.equal(count(),15,'refresh and disconnection preserve expansion');
  assert.match(latest().innerHTML,/data-offline="1"/);
  click();assert.equal(count(),12);assert.doesNotMatch(latest().innerHTML,/agent:project:s14/);
  assert.equal(p.board.view().rows.length,12);
  click();p.host.isOpen=false;p.fire('pinkie:metre-board-closed');
  p.host.isOpen=true;p.fire('pinkie:metre-board-open');await p.tick();
  assert.equal(count(),12,'reopening resets the fold state');
  p.dispose();
  const other=await fixture(t,{mode:'project',running:15});
  other.host.isOpen=true;other.fire('pinkie:metre-board-open');await other.tick();
  assert.equal(other.filled.length,0);
  assert.equal(other.board.view().rows.length,12);
});

test('Metre list does not offer unfold when there are at most 12 active sessions',async t=>{
  const p=await fixture(t,{mode:'metre',running:12});
  p.host.isOpen=true;p.fire('pinkie:metre-board-open');await p.tick();
  assert.doesNotMatch(p.filled.at(-1).node.innerHTML,/data-sb-fold/);
});

// #731: with the legacy fallback retired there must still be exactly one
// native owner, one list read, no panel before it is opened, and a single slot.
test('原生看板在：不重复画胶囊、不重复读数字、不开额外面板、不重复填 Metre「全部会话」',async t=>{
  const p=await fixture(t);
  p.controller.attach();p.fire('laolao:sessions-changed');await p.tick();
  assert.equal(document.querySelectorAll('.pk-sb-pill').length,1);
  assert.equal(p.lists(),1);
  assert.equal(document.querySelectorAll('.pk-sb-panel').length,0);
  assert.equal(typeof window.Pinkie.sessionBoardUi,'undefined');
  p.dispose();
  const m=await fixture(t,{mode:'metre',running:3});
  m.controller.attach();m.host.isOpen=true;m.fire('pinkie:metre-board-open');await m.tick();
  assert.equal(m.lists(),1);
  assert.equal(document.querySelectorAll('.pk-sb-metre[data-native]').length,1);
  assert.equal(document.querySelectorAll('.pk-sb-pill').length,1);
});

test('原生侧栏替换：撤掉旧胶囊和面板，不再由已卸载实例读取',async t=>{
  const p=await fixture(t);
  p.fire('laolao:sessions-changed');await p.tick();
  const pill=p.pill();assert.equal(pill.textContent.trim(),'在跑 2');
  assert.equal(p.controller.open(),true);await p.tick();
  assert.equal(p.controller.isOpen(),true);
  p.dispose();
  assert.equal(p.controller.isOpen(),false);
  assert.equal(pill.isConnected,false);
  assert.equal(document.querySelectorAll('.pk-sb-panel').length,0);
  const next=await fixture(t);
  const before=p.lists();p.advance(6000);p.fire('laolao:sessions-changed');await p.tick();
  assert.equal(p.lists(),before,'卸载后不再读数字');
  next.fire('laolao:sessions-changed');await next.tick();
  assert.equal(next.lists(),1);
  assert.equal(document.querySelectorAll('.pk-sb-pill').length,1);
});
