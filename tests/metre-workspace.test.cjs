// S1/K1/K2/K3: exercise the shipped Core boot through its real DOM and
// public Pinkie.metreWorkspace API, rather than the retired injection VM.
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const INJ=path.join(__dirname,'../ui/injections');
const read=name=>fs.readFileSync(path.join(INJ,name),'utf8');
const MARK={running:'.pinkie-session-status--running',waiting:'.pinkie-session-status--waiting',error:'.pinkie-session-status--error',unread:'.pinkie-session-unread'};

// The fixture stays on a loopback-routed synthetic document; no real chat,
// gateway or stop command is sent. Use actual DOM visibility and events.
async function workspacePage(t,{mode='metre',platform='Win32'}={}){
  const {metrePage}=await import('./helpers/metre-page.mjs');
  const page=await metrePage(t,()=>!!window.Pinkie?.metreWorkspace,({mode,platform})=>{
    Object.defineProperty(navigator,'platform',{value:platform});
    document.documentElement.dataset.laolaoMode=mode;
    localStorage.setItem('laolao:active-mode',mode);
    document.body.innerHTML='<aside class="sidebar"><div class="laolao-session-controls"></div><div id="laolao-session-manager"></div></aside><div class="agent-chat__input"></div>';
  },{mode,platform});
  await page.evaluate(mode=>{document.documentElement.dataset.laolaoMode=mode;window.Pinkie.metreWorkspace.ensure();},mode);
  return page;
}

test('S1 native filter: singleton, markers/counts, menu keyboard/focus, other modes',async t=>{
  const page=await workspacePage(t);
  const result=await page.evaluate(()=>{
    const api=window.Pinkie.metreWorkspace,root=document.documentElement,host=document.querySelector('#laolao-session-manager');
    const btn=document.querySelector('.pk-metre-nav--filter');
    const attr=()=>({className:btn.className,hasPopup:btn.getAttribute('aria-haspopup'),pressed:btn.getAttribute('aria-pressed'),label:btn.querySelector('span').textContent});
    const initial=attr();api.ensure();const count=document.querySelectorAll('.pk-metre-nav--filter').length;
    const row=(marks=[],part=false)=>{const el=document.createElement('div');el.className='session-row-host'+(part?' pinkie-session-part':'');el.innerHTML='<a class="sidebar-recent-session__link">session</a>'+marks.map(mark=>`<span class="pinkie-session-${mark}"></span>`).join('');host.append(el);};
    row(['status--running']);row(['status--waiting','unread']);row(['unread']);row([]);row(['status--running'],true);
    const counts=api.counts(),set=api.setFilter('unread'),selected=attr(),mark=root.getAttribute('data-pk-mw-filter');const invalid=api.setFilter('bogus'),invalidAttr=root.hasAttribute('data-pk-mw-filter');
    host.querySelectorAll('.session-row-host').forEach(e=>e.remove());row(['status--error']);row();
    let reachedDocument=false; const listen=()=>{reachedDocument=true};document.addEventListener('keydown',listen,true);
    const closed=api.menuEscape(new KeyboardEvent('keydown',{key:'Escape',cancelable:true}));btn.click();const menu=document.querySelector('.pk-mw-filter-menu'),items=[...menu.querySelectorAll('.pk-mw-filter-menu__item')];
    const opened={role:menu.getAttribute('role'),expanded:btn.getAttribute('aria-expanded'),labels:items.map(i=>i.querySelector('.pk-mw-filter-menu__label').textContent),counts:items.map(i=>i.querySelector('.pk-mw-filter-menu__count').textContent),roles:items.map(i=>i.getAttribute('role'))};
    items[4].click();const picked={filter:root.getAttribute('data-pk-mw-filter'),menu:!!document.querySelector('.pk-mw-filter-menu'),expanded:btn.getAttribute('aria-expanded'),focused:document.activeElement===btn};
    btn.click();const ev=new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true});document.activeElement.dispatchEvent(ev);const escaped={prevented:ev.defaultPrevented,reachedDocument,menu:!!document.querySelector('.pk-mw-filter-menu'),focused:document.activeElement===btn};document.removeEventListener('keydown',listen,true);
    const second=api.menuEscape(new KeyboardEvent('keydown',{key:'Escape',cancelable:true}));
    root.dataset.laolaoMode='project';btn.remove();api.ensure();const other={buttons:document.querySelectorAll('.pk-metre-nav--filter').length,set:api.setFilter('running'),attr:root.hasAttribute('data-pk-mw-filter')};
    return {initial,count,counts,set,selected,mark,invalid,invalidAttr,opened,picked,closed,escaped,second,other};
  });
  assert.match(result.initial.className,/\bpk-metre-nav\b/);assert.match(result.initial.className,/\bpinkie-sidebar-entry\b/);
  assert.deepEqual({...result.initial,className:undefined},{className:undefined,hasPopup:'menu',pressed:'false',label:'筛选'});assert.equal(result.count,1);
  assert.deepEqual(result.counts,{'':4,running:1,waiting:1,error:0,unread:2});assert.equal(result.set,'unread');assert.equal(result.mark,'unread');assert.equal(result.selected.pressed,'true');assert.equal(result.selected.label,'筛选 · 未读');assert.equal(result.invalid,'');assert.equal(result.invalidAttr,false);
  assert.deepEqual(result.opened,{role:'menu',expanded:'true',labels:['全部会话','在跑','等你回复','未读','上一轮出错'],counts:['2','0','0','0','1'],roles:Array(5).fill('menuitemradio')});
  assert.deepEqual(result.picked,{filter:'error',menu:false,expanded:'false',focused:true});assert.equal(result.closed,false);assert.deepEqual(result.escaped,{prevented:true,reachedDocument:false,menu:false,focused:true});assert.equal(result.second,false);assert.deepEqual(result.other,{buttons:0,set:'',attr:false});
});

test('K2 native Esc: stop, default/IME/layer/mode guards and precise 500ms clear',async t=>{
  const page=await workspacePage(t);
  const r=await page.evaluate(()=>{
    const api=window.Pinkie.metreWorkspace,root=document.documentElement,input=document.querySelector('.agent-chat__input');let clicks=0,events=[];
    const stop=document.createElement('button');stop.className='chat-send-btn--stop';stop.textContent='stop';stop.onclick=()=>clicks++;input.append(stop);
    function press(options={},target=null,stamp=1000,prevent=false){const e=new KeyboardEvent('keydown',{key:'Escape',code:'Escape',cancelable:true,...options});Object.defineProperty(e,'timeStamp',{value:stamp});Object.defineProperty(e,'target',{value:target});if(prevent)e.preventDefault();return [api.handleKey(e),e.defaultPrevented];}
    const stopping=press();const layer=document.createElement('div');layer.setAttribute('role','dialog');layer.textContent='dialog';document.body.append(layer);const layered=press();layer.remove();const prevented=press({},null,1000,true),composing=press({isComposing:true});stop.disabled=true;const disabled=press();root.dataset.laolaoMode='chat';stop.disabled=false;const other=press();root.dataset.laolaoMode='metre';stop.remove();
    const box=document.createElement('textarea');box.value='草稿一句';box.addEventListener('input',e=>events.push(e.type));input.append(box);
    const first=press({},box,2000),slow=press({},box,2800),slowValue=box.value,rapid=press({},box,3100),cleared=box.value;box.value='x';const after=press({},box,3200);
    return {stopping,layered,prevented,composing,disabled,other,clicks,first,slow,slowValue,rapid,cleared,events,after};
  });
  assert.deepEqual(r,{stopping:['stop',true],layered:[false,false],prevented:[false,true],composing:[false,false],disabled:[false,false],other:[false,false],clicks:1,first:[false,false],slow:[false,false],slowValue:'草稿一句',rapid:['clear',true],cleared:'',events:['input'],after:[false,false]});
});

for(const mac of [false,true])test('K3 native session shortcut navigation, guards, visibility and filtering '+(mac?'Mac':'Windows'),async t=>{
  const page=await workspacePage(t,{platform:mac?'MacIntel':'Win32'});
  const r=await page.evaluate(mac=>{
    const api=window.Pinkie.metreWorkspace,host=document.querySelector('#laolao-session-manager'),root=document.documentElement;let rows=[];
    function set(defs){host.querySelectorAll('.session-row-host').forEach(e=>e.remove());rows=defs.map((def,i)=>{const row=document.createElement('div');row.className='session-row-host'+(def.active?' sidebar-recent-session--active':'');row.style.display=def.hidden?'none':'block';const l=document.createElement('a');l.className='sidebar-recent-session__link';l.textContent='session '+i;row.append(l);if(def.unread){const mark=document.createElement('span');mark.className='pinkie-session-unread';row.append(mark);}const record={clicks:0};l.onclick=()=>record.clicks++;host.append(row);return record;});}
    const press=(options,target=null)=>{const e=new KeyboardEvent('keydown',{cancelable:true,...options});Object.defineProperty(e,'target',{value:target});return [api.handleKey(e),e.defaultPrevented];};
    const nav=mac?{metaKey:true}:{ctrlKey:true};const wrong=mac?{ctrlKey:true}:{metaKey:true};
    set([{active:true},{},{hidden:true},{}]);const jump=press({key:'2',code:'Digit2',...nav}),skip=press({key:'3',code:'Digit3',...nav}),missing=press({key:'9',code:'Digit9',...nav}),wrongMod=press({key:'1',code:'Digit1',...wrong}),alt=press({key:'1',code:'Digit1',...nav,altKey:true}),jumps=rows.map(r=>r.clicks);
    set([{},{active:true},{}]);const next=press({key:'Tab',ctrlKey:true}),prev=press({key:'Tab',ctrlKey:true,shiftKey:true}),walk=rows.map(r=>r.clicks);set([{},{active:true}]);press({key:'Tab',ctrlKey:true});const wrap=rows.map(r=>r.clicks);
    set([{active:true},{},{unread:true},{unread:true}]);api.setFilter('unread');press({key:'1',code:'Digit1',...nav});press({key:'Tab',ctrlKey:true});const filtered=rows.map(r=>r.clicks);api.setFilter('');
    const editor=document.createElement('div');editor.className='monaco-editor';const code=press({key:'2',code:'Digit2',...nav},editor);root.dataset.laolaoMode='learning';const other=press({key:'2',code:'Digit2',...nav});const after=rows.map(r=>r.clicks);
    return {jump,skip,missing,wrongMod,alt,jumps,next,prev,walk,wrap,filtered,code,other,after};
  },mac);
  assert.deepEqual(r,{jump:['jump',true],skip:['jump',true],missing:[false,true],wrongMod:[false,false],alt:[false,false],jumps:[0,1,0,1],next:['jump',true],prev:['jump',true],walk:[1,0,1],wrap:[1,0],filtered:[0,0,2,0],code:[false,false],other:[false,false],after:[0,0,2,0]});
});

test('K1 native palette actions: search/route pass-through, availability, drafts, recent ordering, idempotence and mode guard',async t=>{
  const page=await workspacePage(t);
  const r=await page.evaluate(async()=>{
    const api=window.Pinkie.metreWorkspace,root=document.documentElement,controls=document.querySelector('.laolao-session-controls'),input=document.querySelector('.agent-chat__input');
    // Actual native wrapper targets an existing palette's API. Give it a
    // synthetic stand-in with inert search/navigation, not a real RPC.
    const palette={};const lookup=document.querySelector.bind(document);document.querySelector=selector=>selector==='openclaw-command-palette'?palette:lookup(selector);let searched=[],routes=[];
    for(const sel of ['.pk-metre-nav--board','.pk-wb-reopen','details.chat-controls__model','details.chat-controls__model-picker','.agent-chat__input textarea'])document.querySelectorAll(sel).forEach(e=>e.remove());
    // Native boot normally publishes SessionTools; explicitly model the old
    // negative fixture with no export capability, not an unavailable UI call.
    Object.defineProperty(window,'PinkieSessionTools',{value:undefined,configurable:true});
    Object.defineProperty(window,'__pinkieSessionTools',{value:undefined,configurable:true});
    palette.open=true;palette.sessionItems=[];palette.activeIndex=3;palette.searchSessions=async function(q){searched.push(q);this.sessionItems=[{id:'session-a',action:'session:agent:metre:a',label:'会话 A'}];};palette.onNavigate=route=>routes.push(route);
    api.ensurePalette();const original=palette.searchSessions;api.ensurePalette();const idempotent=original===palette.searchSessions;
    await palette.searchSessions('');const absent=palette.sessionItems.map(i=>i.id);
    const disabled=document.createElement('button');disabled.className='pk-wb-reopen';disabled.disabled=true;controls.append(disabled);await palette.searchSessions('');const disabledAbsent=!palette.sessionItems.some(i=>i.id==='pinkie-mw-workbench');
    let boardClicks=0;const board=document.createElement('button');board.className='pk-metre-nav--board';board.onclick=()=>boardClicks++;controls.append(board);
    const split=document.createElement('button');split.setAttribute('aria-label','分屏工作区：在右侧打开另一个模式');controls.append(split);
    await palette.searchSessions('');const items=palette.sessionItems.map(i=>({label:i.label,action:i.action,category:i.category})),active=palette.activeIndex;
    await palette.searchSessions('总谱');const searchedBoard=palette.sessionItems.map(i=>i.label);
    const box=document.createElement('textarea');let events=[];box.addEventListener('input',e=>events.push(e.type));input.style.cssText='position:fixed;display:block;visibility:visible;top:200px;left:200px;width:200px;height:80px';box.style.cssText='display:block;visibility:visible;width:180px;height:60px';input.append(box);
    palette.onNavigate('pinkie-mw:board');palette.onNavigate('pinkie-mw:btw');const btw={value:box.value,events:[...events],focused:document.activeElement===box};palette.onNavigate('pinkie-mw:goal');const goal=box.value;palette.onNavigate('sessions');const invalid=api.runAction('nope');
    localStorage.removeItem('pinkie.metre.palette.recent.v1');palette.onNavigate('pinkie-mw:split');await palette.searchSessions('');const recent=palette.sessionItems.slice(0,2).map(i=>[i.id,i.description]);
    root.dataset.laolaoMode='thinking';await palette.searchSessions('');const other=palette.sessionItems.map(i=>i.label),otherAction=api.runAction('board');document.querySelector=lookup;
    return {absent,disabledAbsent,items,active,searched,searchedBoard,boardClicks,btw,goal,routes,invalid,recent,idempotent,other,otherAction};
  });
  for(const id of ['pinkie-mw-board','pinkie-mw-workbench','pinkie-mw-model','pinkie-mw-btw','pinkie-mw-export'])assert.ok(!r.absent.includes(id),id);
  assert.ok(r.disabledAbsent);assert.deepEqual(r.items.slice(0,3).map(i=>i.label),['打开总谱','分屏：在右侧打开另一个模式','会话筛选']);assert.equal(r.items.at(-1).label,'会话 A');assert.equal(r.active,0);assert.ok(r.items.slice(0,3).every(i=>i.action.startsWith('nav:pinkie-mw:')&&i.category==='navigation'));assert.deepEqual(r.searched.slice(0,4),['','','','总谱']);assert.deepEqual(r.searchedBoard,['打开总谱','会话 A']);assert.equal(r.boardClicks,1);assert.deepEqual(r.btw,{value:'/btw ',events:['input'],focused:true});assert.equal(r.goal,'/goal ');assert.deepEqual(r.routes,['sessions']);assert.equal(r.invalid,false);assert.deepEqual(r.recent,[['pinkie-mw-split','最近用过'],['pinkie-mw-board','Metre']]);assert.equal(r.idempotent,true);assert.deepEqual(r.other,['会话 A']);assert.equal(r.otherAction,false);
});

// A comma in :is(), :has() or a quoted attribute is not a new selector.
function splitTopLevelSelectors(rule) {
  const selectors = [];
  let start = 0, parens = 0, brackets = 0, quote = '';
  for (let i = 0; i < rule.length; i++) {
    const char = rule[i];
    if (char === '\\') {
      i++;
    } else if (quote) {
      if (char === quote) quote = '';
    } else if (char === '"' || char === "'") {
      quote = char;
    } else if (char === '[') {
      brackets++;
    } else if (char === ']') {
      brackets--;
    } else if (!brackets && char === '(') {
      parens++;
    } else if (!brackets && char === ')') {
      parens--;
    } else if (char === ',' && parens === 0 && brackets === 0) {
      selectors.push(rule.slice(start, i).trim());
      start = i + 1;
    }
    assert.ok(parens >= 0 && brackets >= 0, 'unbalanced selector list');
  }
  assert.ok(!quote && parens === 0 && brackets === 0, 'unbalanced selector list');
  selectors.push(rule.slice(start).trim());
  return selectors;
}

function assertMetreSelectors(rule) {
  for (const sel of splitTopLevelSelectors(rule)) {
    assert.ok(sel.startsWith('html[data-laolao-mode="metre"]') || sel.startsWith('html:not([data-laolao-mode="metre"])'), `只对 Metre 生效：${sel}`);
  }
}

test('S1: nested selector lists stay intact and an unscoped top-level branch still fails', () => {
  const scoped = 'html[data-laolao-mode="metre"] .row:not(:has(:is(.running, [data-value="a,b"])))';
  const other = 'html:not([data-laolao-mode="metre"]) .pk-mw-filter-menu';
  assert.deepEqual(splitTopLevelSelectors(`${scoped}, ${other}`), [scoped, other]);
  assert.doesNotThrow(() => assertMetreSelectors(`${scoped}, ${other}`));
  assert.throws(() => assertMetreSelectors(`${scoped}, .outside`), /只对 Metre 生效：\.outside/);
});

test('S1: the stylesheet hides only rows (and emptied groups) without the chosen marker, Metre only, no !important', async () => {
  const {nativeWorkspaceCss} = await import('./helpers/native-workspace-css.mjs');
  const css = await nativeWorkspaceCss();
  assert.equal(/!\s*important/i.test(css), false);
  const flat = css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s+/g, ' ');
  for (const [id, mark] of Object.entries(MARK)) {
    const row = `html[data-laolao-mode="metre"][data-pk-mw-filter="${id}"] #laolao-session-manager .session-row-host:not(.pinkie-session-part):not(:has(${mark}))`;
    const group = `html[data-laolao-mode="metre"][data-pk-mw-filter="${id}"] #laolao-session-manager .laolao-group:not(:has(${mark}))`;
    for (const sel of [row, group]) {
      const at = flat.indexOf(sel);
      assert.ok(at >= 0, `缺少规则：${sel}`);
      assert.match(flat.slice(at, flat.indexOf('}', at)), /\{ ?display: none;/);
    }
  }
  for (const rule of flat.split('}').map((r) => r.split('{')[0].trim()).filter(Boolean)) {
    assertMetreSelectors(rule);
  }
});


// Native ownership replaces both registrations; no stale file path survives.
test('Metre workspace script and stylesheet are natively owned',()=>{
  for(const ext of ['js','css']){const f='laolao-metre-workspace.'+ext;assert.equal(fs.existsSync(path.join(INJ,f)),false);assert.ok(!read('laolao-head.fragment.html').includes(f));const regions=JSON.parse(read('regions.json'));assert.ok(!(regions.regions||regions).find(r=>r.id==='metre').files.includes(f));}
});

test('workspace cold boot outside Metre is inert',async t=>{
  const page=await workspacePage(t,{mode:'project'});
  assert.deepEqual(await page.evaluate(()=>({buttons:document.querySelectorAll('.pk-metre-nav--filter').length,set:window.Pinkie.metreWorkspace.setFilter('running'),attr:document.documentElement.hasAttribute('data-pk-mw-filter')})),{buttons:0,set:'',attr:false});
});

test('native workspace attaches/detaches without a private interval, observer or uncontracted global',async t=>{
  const page=await workspacePage(t);
  const r=await page.evaluate(()=>{
    const api=window.Pinkie.metreWorkspace,originalInterval=window.setInterval,OriginalObserver=window.MutationObserver;
    api.detach();const before=Object.getOwnPropertyNames(window).filter(k=>k.startsWith('__')).sort();const watch=window.Pinkie.domWatch,originalPoll=watch.poll,timersBefore=watch.stats().timerCount;let sharedDepth=0;const counts={privateIntervals:0,sharedIntervals:0,polls:0,observers:0};
    // The approved Product domWatch poll owns its one interval. Distinguish
    // this shared timer from any direct interval by the native workspace.
    watch.poll=function(...args){counts.polls++;sharedDepth++;try{return originalPoll.apply(this,args);}finally{sharedDepth--;}};
    window.setInterval=(...args)=>{counts[sharedDepth?'sharedIntervals':'privateIntervals']++;return originalInterval.apply(window,args)};
    window.MutationObserver=class extends OriginalObserver{constructor(...args){counts.observers++;super(...args)}};
    try{api.attach();api.attach();api.detach();const after=Object.getOwnPropertyNames(window).filter(k=>k.startsWith('__')).sort();return {...counts,timerDelta:watch.stats().timerCount-timersBefore,frozen:Object.isFrozen(api),newGlobals:after.filter(k=>!before.includes(k))};}
    finally{watch.poll=originalPoll;window.setInterval=originalInterval;window.MutationObserver=OriginalObserver;api.attach();}
  });
  assert.deepEqual(r,{privateIntervals:0,sharedIntervals:1,polls:1,observers:0,timerDelta:0,frozen:true,newGlobals:[]});
});
