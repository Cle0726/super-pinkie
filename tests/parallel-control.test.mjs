import './fixtures/enable-pc-duet.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
import {createHalo} from '../services/mode-architecture/windows-halo.mjs';
import {createLiveScreen,startWorker} from '../services/mode-architecture/live-screen.mjs';
import {createDeskTool,runSteps,deskHintBlock,driverPress,macDriver} from '../services/mode-architecture/desk.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createCuaComputerTool} from '../services/mode-architecture/computer-tool.mjs';
import {parallelArgs,withDesktopLease,inputCommand} from '../services/mode-architecture/parallel-control.mjs';
import {BrowserSiteMemory,AppBrowserServers,createAppBrowserTool,registerAppBrowserLifecycle} from '../services/mode-architecture/app-browser.mjs';
import {phonePlaybookBlock} from '../services/mode-architecture/phone-playbooks.mjs';

const target={pid:42,window_id:83}, other={...target,window_id:84};
const read={action:'get_window_state',arguments:target};
const click={action:'click',arguments:{...target,element_token:'s:1'}};
const fixture=()=>{
  let proc,interrupts=0;
  const lines=[];
  const halo=createHalo({platform:'win32',launch:()=>{
    proc=Object.assign(new EventEmitter(),{stdin:new PassThrough(),stdout:new PassThrough(),stderr:new PassThrough()});
    proc.stdin.on('data',line=>lines.push(String(line).trim()));
    return proc;
  }});
  const live=createLiveScreen({worker:{stop(){},async run(){}},halo,interrupt:()=>interrupts++});
  const say=line=>proc.stdout.write(line+'\n');
  halo.warm({standby:true});say('ready');
  return {halo,live,lines,say,proc,interrupts:()=>interrupts};
};
test('pause cancels, manual takeover does not resume, fresh proof scoped to target, call and session',async t=>{
  const {halo,live,lines,say,interrupts}=fixture();
  t.after(()=>halo.close());
  const gate=(params,session='s',id='a')=>live.gate('computer',params,session,id);
  const done=(id,success=true,observed={...target,snapshot:'s',capture:17})=>live.finished('computer','s',read,success,{observed},id);
  await gate(read,'s','old');
  await gate(read,'b');
  say('visible');say('pause');say('pause');
  assert.equal(interrupts(),1);
  assert.match(await gate(click),/暂停/);
  assert.equal(await live.gate('app_browser',{action:'read'},'web'),undefined);
  live.control({action:'take'},{who:'p'});
  assert.ok(lines.includes('hide'));
  say('resume');assert.ok(halo.paused);
  live.control({action:'release'},{who:'p'});
  assert.equal(lines.at(-1),'paused');
  assert.match(await gate(read),/暂停/);
  say('resume');
  assert.match(await gate(click),/重新查看/);
  await gate(read);done('old');done('a',false);
  assert.match(await gate(click),/重新查看/);
  await gate(read);done('a',true,other);
  assert.match(await gate(click),/重新查看/);
  await gate(read);done('a');
  assert.match(await gate({...click,arguments:other}),/重新查看/);
  assert.match(await gate(click,'b'),/重新查看/);
  assert.match(await gate({action:'click',arguments:{...target,x:10,y:20}}),/旧坐标/);
  assert.match(await gate({action:'click',arguments:{...target,x:10,y:20,capture_id:6}}),/旧坐标/);
  assert.match(await gate({action:'click',arguments:{...target,element_token:'old:1'}}),/新控件/);
  assert.match(await gate({action:'run_steps',arguments:{...target,steps:[{click:{element_token:'old:1'}}]}}),/新控件/);
  assert.equal(await gate({action:'click',arguments:{...target,x:10,y:20,capture_id:17}}),undefined);
  assert.equal(await gate(click),undefined);
  assert.match(await live.gate('computer_flow',{do:'run_flow',name:'old'},'s'),/重新查看/);
});
test('no desktop halo for browser only and no stationary driver hold after last desktop session returns',async t=>{
  const {halo,live,lines}=fixture();t.after(()=>halo.close());
  await live.gate('app_browser',{action:'open'},'a');
  await live.gate('app_browser',{action:'fast',template:'compare'},'phone');
  await live.gate('computer',{action:'list_tools'},'a');
  await live.gate('computer_flow',{do:'flows'},'a');
  assert.deepEqual(lines,[]);
  await live.gate('computer',read,'a');
  await live.gate('computer',read,'b');
  await live.gate('app_browser',{action:'snapshot'},'a');
  assert.deepEqual(lines,['hold','stage reading']);
  live.turnEnded('b');assert.deepEqual(lines,['hold','stage reading','release']);
});
test('after pause a path across windows requires both current path captures',async t=>{
  const {live,halo,say}=fixture();
  t.after(()=>halo.close());
  await live.gate('computer',read,'s','init');
  say('visible');say('pause');say('resume');
  const execute=()=>live.gate('computer',{action:'window_path',arguments:{capture_id:'src',destination_id:'dst'}},'s','drag');
  const refresh=async(args,capture)=>{
    const params={action:'window_path_view',arguments:args};
    assert.equal(await live.gate('computer',params,'s',capture),undefined);
    live.finished('computer','s',params,true,{observed:{...args,capture,pathView:true}},capture);
  };
  assert.match(await execute(),/重新查看/);
  await refresh(target,'src');
  assert.match(await execute(),/重新查看/);
  await refresh(other,'dst');
  assert.equal(await execute(),undefined);
  say('pause');say('resume');
  assert.match(await execute(),/重新查看/);
});
test('after pause a transfer needs fresh reads of BOTH windows, not only its destination',async t=>{
  const {live,halo,say}=fixture();
  t.after(()=>halo.close());
  await live.gate('computer',read,'s','init');
  say('visible');say('pause');say('resume');
  const source={...other,window_title:'catalog'};
  const transfer={action:'window_transfer',arguments:{...target,window_title:'draft',source}};
  const refresh=async (args,title,id)=>{
    const params={action:'get_window_state',arguments:args};
    await live.gate('computer',params,'s',id);
    live.finished('computer','s',params,true,{observed:{...args,title,snapshot:'new'}},id);
  };
  await refresh(target,'draft','a');
  assert.match(await live.gate('computer',transfer,'s','tx'),/重新查看/);
  await refresh(other,'other','b');
  assert.match(await live.gate('computer',transfer,'s','tx'),/重新查看/);
  await refresh(other,'catalog','c');
  assert.equal(await live.gate('computer',transfer,'s','tx'),undefined);
});
test('new inspections hold one desktop cursor, leave pause refresh locked, and browser reading never acquires the HUD',async t=>{
  const {halo,live,lines,say}=fixture();
  t.after(()=>halo.close());
  for(const template of ['prices','find_text'])await live.gate('app_browser',{action:'fast',template},'web');
  assert.deepEqual(lines,[]);
  const inspect=async(action,expected)=>{
    const params={action,arguments:{...target,window_title:'private',names:['private']}};
    assert.equal(await live.gate('computer',params,'s',action),undefined);
    assert.equal(lines.at(-1),'stage '+expected);
    live.finished('computer','s',params,true,{state:'appeared'},action);
  };
  await inspect('window_find','locating');
  say('visible');
  await inspect('window_probe','verifying');
  await inspect('window_wait','waiting');
  assert.equal(lines.filter(l=>l==='hold').length,1);
  assert.ok(!lines.includes('release')&&!lines.join('').includes('private'));
  say('pause');
  assert.match(await live.gate('computer',{action:'window_wait'},'s'),/暂停/);
  say('resume');
  await inspect('window_probe','verifying');
  await inspect('window_wait','waiting');
  assert.match(await live.gate('computer',click,'s'),/重新查看/);
});

test('activity shows work, wait and uncertainty without leaking labels, late replies or phone/browser events',async t=>{
  const {halo,live,lines,say}=fixture();t.after(()=>halo.close());
  await live.gate('computer',{action:'window_form',arguments:{window_title:'private name'}},'s','a');
  say('visible');
  halo.activity('typing');halo.activity('typing');halo.activity('typing\nsecret');halo.activity('verifying');
  live.finished('computer','s',read,true,null,'late');
  assert.equal(lines.at(-1),'stage verifying');
  live.finished('computer','s',{action:'window_form'},true,null,'a');
  assert.equal(lines.at(-1),'stage thinking');
  await live.gate('computer',read,'s','b');
  live.finished('computer','s',read,false,null,'b');
  assert.deepEqual(lines,['hold','stage locating','stage typing','stage verifying','stage thinking','stage reading','stage blocked']);
  say('pause');halo.activity('waiting');assert.equal(lines.at(-1),'stop');
});
test('only an existing desktop session reports calls and thinking, even with overlapping helpers',async t=>{
  const {halo,live,lines}=fixture();t.after(()=>halo.close());
  await live.gate('read',{},'s','pre');
  assert.deepEqual(lines,[]);
  await live.gate('computer',click,'s','action');
  live.finished('computer','s',click,true,{},'action');
  await live.gate('read',{},'elsewhere','unrelated');
  assert.equal(lines.at(-1),'stage thinking');
  await live.gate('read',{},'s','a');
  await live.gate('read',{},'s','b');
  live.finished('read','s',{},true,{},'a');
  assert.equal(lines.at(-1),'stage calling');
  live.finished('read','s',{},true,{},'b');
  assert.deepEqual(lines,['hold','stage executing','stage thinking','stage calling','stage thinking']);
  await live.gate('app_browser',{action:'snapshot'},'s');
  await live.gate('read',{},'s','web');
  assert.equal(lines.at(-1),'release');
});
test('explicit desktop input is refused without blocking ordinary test jobs',()=>{
  const signature='pyautogui.';
  for (const name of ['exec','run_tests','nodes','app_browser']){
    assert.equal(inputCommand(name,{action:'serve',command:signature},'win32'),true);
    assert.equal(inputCommand(name,{action:'serve',command:'node --test tests/desk.test.mjs'},'win32'),false);
  }
  assert.equal(inputCommand('app_browser',{action:'read',command:signature},'win32'),false);
  assert.equal(inputCommand('exec',{command:signature},'darwin'),false);
});
test('capability profile only inspects local configuration and does not expose endpoint data or start the HUD',async t=>{
  const {halo,live,lines}=fixture();t.after(()=>halo.close());
  let sends=0;
  const tool=createCuaComputerTool({},undefined,{PINKIE_APP_BROWSER_ENDPOINT:'{"token":"private"}',PINKIE_BROWSER_DESK:'1'},
    {async run(){sends++;}});
  const params={action:'control_profile'};
  await live.gate('computer',params,'s');
  const result=await tool.execute('a',params);
  assert.equal(result.details.embeddedBrowser,'not_configured');
  assert.equal(result.details.desktop,'background_only');
  assert.ok(!JSON.stringify(result).includes('private'));
  assert.deepEqual(lines,[]);assert.equal(sends,0);
  if(process.platform==='win32'){
    const missing=createCuaComputerTool({},undefined,{},null);
    assert.equal((await missing.execute('b',params)).details.desktop,'read_only');
  }
});
test('phone focus only paints positions accepted by the active desktop renderer, never old browser or dock positions',async t=>{
  const {halo,say}=fixture();t.after(()=>halo.close());
  const frames=[];
  const live=createLiveScreen({halo,worker:{run:async job=>{
    frames.push(job);return {data:'x',hash:String(frames.length)};
  }},pointer:async()=>{throw Error('stale SDK cursor');}});
  const snap=async()=>{
    await live.frame({source:'focus'},{who:'p'});
    return frames.at(-1).pointer;
  };
  await live.gate('app_browser',{action:'open'},'s');
  assert.equal(await snap(),undefined);
  await live.gate('computer',read,'s');
  say('visible');say('point -110 320');
  assert.deepEqual(await snap(),{x:-110,y:320});
  say('dock');
  assert.equal(await snap(),undefined);
  say('point 2 3');say('pause');say('point 10 70');
  assert.equal(await snap(),undefined);
  say('resume');
  await live.gate('app_browser',{action:'open'},'s');
  assert.equal(await snap(),undefined);
});
test('cancellation during the foreground check prevents even the first write',async t=>{
  const {halo,say,lines}=fixture();t.after(()=>halo.close());
  const child=Object.assign(new EventEmitter(),{kill(){},send(){assert.fail('unexpected write');}});
  const worker=startWorker({root:'test',pointer:true,holdBetweenCalls:false,halo,forkImpl:()=>child});
  t.after(()=>worker.stop());
  const cancel=new AbortController();
  const running=withDesktopLease(worker,cancel.signal,d=>d.run({op:'tool',tool:'click',args:target},{timeoutMs:3000}));
  say('visible');await new Promise(r=>setImmediate(r));
  assert.equal(lines.at(-1),'check 1 42 83');
  cancel.abort();say('check 1 ok');
  await assert.rejects(running,/未发送/);
  assert.equal(halo.held,false);
});
test('a momentary foreground gap during a user switch rechecks permission without sending a duplicate action',async t=>{
  const {halo,say,lines}=fixture();t.after(()=>halo.close());
  const sent=[];
  const child=Object.assign(new EventEmitter(),{kill(){},send(job){
    sent.push(job);this.emit('message',{id:job.id,result:{ok:true}});
  }});
  const worker=startWorker({root:'test',pointer:true,holdBetweenCalls:false,halo,forkImpl:()=>child});
  t.after(()=>worker.stop());
  const pending=worker.run({op:'tool',tool:'click',args:target});
  say('visible');await new Promise(r=>setImmediate(r));
  say('check 1 switching');say('check 1 ok');
  await new Promise(r=>setTimeout(r,80));
  assert.equal(sent.length,0);assert.equal(lines.at(-1),'check 2 42 83');
  say('check 2 ok');
  await pending;
  assert.equal(sent.length,1);
  const blocked=worker.run({op:'tool',tool:'click',args:target});
  say('visible');await new Promise(r=>setImmediate(r));
  say('check 3 switching');say('pause');say('resume');
  await assert.rejects(blocked);
  await new Promise(r=>setTimeout(r,80));
  assert.equal(sent.length,1);assert.ok(!lines.includes('check 4 42 83'));
});
test('a target left in front waits for the user to rest, and is refused while they keep working',async t=>{
  const {halo,say}=fixture();t.after(()=>halo.close());
  halo.acquire('test');say('visible');
  const rested=halo.backgroundTarget(target,5000);
  say('check 1 busy');
  await new Promise(r=>setTimeout(r,260));
  say('check 2 ok');
  assert.equal(await rested,true);
  const working=halo.backgroundTarget(target,150);
  say('check 3 busy');
  assert.equal(await working,false);
});
test('a prolonged missing foreground never authorizes an action',async t=>{
  const {halo,say}=fixture();t.after(()=>halo.close());
  halo.acquire('test');say('visible');
  const denied=halo.backgroundTarget(target,100);
  say('check 1 switching');
  assert.equal(await denied,false);
});
test('UIA placeholder: only one read-only retry on the same target, never a write or stale result',async t=>{
  const {halo,say}=fixture();t.after(()=>halo.close());
  const calls=[];
  const placeholder="(The UIA provider for hwnd 0x54, class 'HwndWrapper[demo]', did not answer. Refresh the window state for controls.)";
  const child=Object.assign(new EventEmitter(),{kill(){},send(job){
    calls.push(job);
    const tree=calls.length===2 || calls.length===6 ? '- Text "ready"' : placeholder;
    const bound=calls.length===6 ? other : target;
    this.emit('message',{id:job.id,result:{data:{...bound,tree_markdown:tree}}});
  }});
  const worker=startWorker({root:'test',pointer:true,holdBetweenCalls:false,halo,forkImpl:()=>child});
  t.after(()=>worker.stop());
  halo.acquire('test');say('visible');
  const job={op:'tool',tool:'get_window_state',args:{...target,include_screenshot:false}};
  assert.equal((await worker.run(job)).data.tree_markdown,'- Text "ready"');
  assert.equal((await worker.run(job)).isError,true,'do not retry twice');
  assert.equal((await worker.run(job)).isError,true,'replaced target');
  assert.equal((await worker.run(job,{timeoutMs:200})).isError,true,'respect budget');
  const pending=worker.run(job);
  await new Promise(r=>setTimeout(r,20));worker.stop();
  await assert.rejects(pending,/中断/);
  assert.equal(calls.length,8);
  assert.ok(calls.every(c=>c.tool===job.tool && c.args.pid===target.pid && c.args.window_id===target.window_id && !c.args.include_screenshot));
});
test('renderer readiness, pause while waiting, target guard and renderer exit fail closed',async t=>{
  const {halo,say,proc,interrupts,lines}=fixture();t.after(()=>halo.close());
  let sent=0;
  const child=Object.assign(new EventEmitter(),{kill(){},send(){sent++;}});
  const worker=startWorker({root:'test',pointer:true,holdBetweenCalls:false,halo,forkImpl:()=>child});
  t.after(()=>worker.stop());
  const job={op:'tool',tool:'click',args:target};
  const held=worker.run(job);
  say('pause');await assert.rejects(held,/暂停/);say('resume');
  const blocked=worker.run(job);
  say('visible');await new Promise(r=>setImmediate(r));
  assert.equal(lines.at(-1),'check 1 42 83');
  say('check 1 stop');await assert.rejects(blocked,/前台/);
  const gone=worker.run(job);
  proc.emit('exit',1);
  await assert.rejects(gone,/暂停/);
  assert.equal(sent,0);assert.equal(interrupts(),2);
});
test('background-only: structural validation rejects the whole batch before any dispatch',async()=>{
  const calls=[];
  const computer=createCuaComputerTool({},undefined,{}, {async run(x){calls.push(x);return {};}});
  const first={tool:'click',args:{element_token:'a'}};
  const rejected=[
    {action:'launch_app',arguments:{name:'https://example.com'}},{action:'launch_app',arguments:{urls:['https://example.com']}},
    ...['run_script','bring_to_front','clipboard_write','set_config','set_window_frame','browser_cdp','other'].map(action=>({action,arguments:target})),
    ...[{...target,delivery_mode:'foreground'},{...target,foreground_fallback:true},{...target,target:{kind:'desktop'}},{pid:42},{...target,session:'other'}].map(args=>({action:'click',arguments:args})),
    {action:'invoke_menu',arguments:{...target,path:['文件','保存']}},
    {action:'hotkey',arguments:{...target,keys:[]}},{action:'press_key',arguments:{...target,key:' '}},
    {action:'run_steps',arguments:{...target,steps:[first],foreground_fallback:true}},
    ...[{tool:'run_script',args:{}},{tool:'click',delivery_mode:'foreground'},{click:{target:{kind:'desktop'}}},
      {tool:'click',args:other},{tool:'click',args:{},delivery_mode:'foreground'},
      {tool:'set_value',args:{foreground_fallback:true}},{tool:'click',wait_for:{window:'another'}}].map(step=>({action:'run_steps',arguments:{...target,steps:[first,step]}}))
  ];
  for (const p of rejected) assert.ok((await computer.execute('a',p)).isError,JSON.stringify(p));
  assert.equal(calls.length,0);
  const args=parallelArgs('run_steps',{...target,steps:[first,{click:{name:'go'}},{tool:'set_value',name:'Subject',value:'x'}]});
  assert.equal(args.foreground_fallback,false);
  assert.ok(args.steps.every(s=>s.args.delivery_mode==='background'));
});
test('old and variable-injected desktop flows fail before a safe prefix; no driver means no write',async()=>{
  for(const op of ['clipboard_set','clipboard_get','window_set','close_app','open']){
    let sent=false;
    const store={get:()=>({steps:[{op:'windows'},{op:'{{op}}',name:'Test',window:'X',keys:'enter',text:'x',x:2,y:1,target:'x'}]})};
    const tool=createDeskTool({},{store,platform:'win32',runner:()=>{sent=true;}});
    const r=await tool.execute('1',{do:'run_flow',name:'old',vars:{op}});
    assert.match(r.content[0].text,/只在后台操作/);assert.equal(sent,false);
  }
  await assert.rejects(runSteps([{op:'ui_set',name:'Subject',window:'B',value:'x'}],{platform:'win32',driver:null}),/后台执行器不可用/);
});
test('her own background keys and mouse are not filtered by key name or button',()=>{
  for (const [action,args] of [['hotkey',{keys:['ctrl','c']}],['hotkey',{keys:['ctrl','v']}],['hotkey',{keys:['alt','f4']}],
    ['press_key',{key:'a',modifiers:['ctrl']}],['press_key',{key:'delete'}],
    ['drag',{from_x:1,from_y:1,to_x:40,to_y:40,button:'right'}],['drag',{from_x:1,from_y:1,to_x:40,to_y:40,modifier:['shift']}]])
    assert.equal(parallelArgs(action,{...target,...args}).delivery_mode,'background',action+JSON.stringify(args));
});
test('one worker lease protects two competing batches; a new pause epoch invalidates the tail',async()=>{
  const sent=[];let entered,finish;
  const started=new Promise(r=>entered=r);
  const driver={epoch:0,run(job){
    sent.push(job);entered();
    return new Promise(resolve=>{finish=()=>resolve({data:{steps:[{ok:true}]}});});
  }};
  const computer=createCuaComputerTool({},undefined,{},driver);
  const executing=computer.execute('one',{action:'run_steps',arguments:{...target,steps:[{click:{name:'first'}},{click:{name:'second'}}]}});
  await started;
  await assert.rejects(withDesktopLease(driver,null,()=>{}),/另一组/);
  driver.epoch++;finish();
  assert.match((await executing).details.error,/中断/);
  assert.equal(sent.length,1);assert.equal(sent[0].args.steps.length,1);
});
test('a timer or failed acknowledgement cannot blindly repeat the first write',async()=>{
  const sent=[];
  const driver={async run(job){sent.push(job);return {data:{steps:[{ok:false}]}};}};
  const tool=createCuaComputerTool({},undefined,{},driver);
  const r=await tool.execute('one',{action:'run_steps',arguments:{...target,steps:[{click:{name:'Save'}},{click:{name:'OK'}}]}});
  assert.equal(r.isError,true);assert.equal(sent.length,1);
});

test('desktop and remote plans agree on browser first, status, worksheets, unknown targets and negation',()=>{
  const opts={platform:'win32',store:{list:()=>[]},isPhone:true};
  for(const planner of [deskHintBlock,phonePlaybookBlock]) {
    for(const [prompt,template] of [['打开浏览器看官网','app_browser'],['对比这两个网页','template=compare'],
      ['打开浏览器查官网','app_browser'],['比较这几个页面','template=compare'],
      ['看一下官网，帮我查报名截止时间','template=dates'],['打开网站找下载入口','template=links'],
      ['打开网页进行站内搜索','template=search'],['帮我看网页上的图表','template=chart']]) {
      const hint=planner(prompt,opts);
      assert.ok(hint.includes(template),prompt);
      assert.doesNotMatch(hint,/computer_flow|expect_label|outputFile/);
    }
    assert.match(planner('帮我在桌面版填表',opts),/window_form/);
    assert.match(planner('查看软件的进度',opts),/window_status/);
    assert.match(planner('操作新软件 Millstone',opts),/只在后台操作/);
    assert.equal(planner('不要操作电脑',opts),'');
    assert.equal(planner('不要打开浏览器',opts),'');
    assert.equal(planner('今天心情不错',opts),'');
  }
});

function scenario(tree, transform) {
  const jobs=[];
  const driver={async run(job){
    jobs.push(job);
    const data={...target,window_title:'Draft',snapshot_id:'s',tree_markdown:tree};
    return transform?.(job,jobs,data) || (job.tool==='run_steps'?{data:{steps:[{ok:true}]}}:{data});
  }};
  return {jobs,execute:(action,args)=>createCuaComputerTool({},undefined,{},driver).execute('id',{action,arguments:args})};
}
const field={name:'Subject',value:'local'};
const form={...target,window_title:'Draft',fields:[field]};
const row='- [1] Edit "Subject" [actions=[set_value]]';
const same='- [1] Edit "Subject" [value="local" actions=[set_value]]';
test('window_form validates every field first; existing text, protected names, disabled, ambiguous and stale reads never write',async()=>{
  for(const [tree,params] of [[row+'\n'+row,form],[same.replace('local','other'),form],
      [row.replace('actions=','enabled=false actions='),form],[row.replace('actions=','password=true actions='),form],
      [row,{...form,window_title:'Wrong'}],[row,{...form,fields:[field,field]}],
      [row,{...form,fields:[field,{name:'not found',value:'x'}]}],[row,{...form,fields:[{name:'验证码',value:'123'}]}]]){
    const {jobs,execute}=scenario(tree);
    assert.equal((await execute('window_form',params)).isError,true);
    assert.ok(jobs.every(j=>j.tool==='get_window_state'&&j.args.include_screenshot===false));
  }
  const {jobs,execute}=scenario(same);
  assert.equal((await execute('window_form',form)).details.filled,0);
  assert.equal(jobs.length,1);
});
test('window_form checks the actual read-back and never replays an unconfirmed submission',async()=>{
  for (const verified of [true,false]) {
    const {jobs,execute}=scenario(row,(job,calls,data)=>calls.length===3&&verified ? {data:{...data,tree_markdown:same}} : undefined);
    const result=await execute('window_form',form);
    assert.equal(result.isError,!verified);
    assert.deepEqual(jobs.map(j=>j.tool),['get_window_state','run_steps','get_window_state']);
    assert.equal(jobs[1].args.steps[0].tool,'set_value');
    assert.ok(!result.content[0].text.includes('local'));
  }
});
test('window_status only uses static labels from unambiguous and unchanged windows',async()=>{
  const tree='- [1] Edit "成功"\n- [2] Text "尚未完成"\n- [3] ProgressBar "57%"';
  const {jobs,execute}=scenario(tree,(job,calls,data)=>{
    if (job.tool==='list_windows')return {data:{windows:['Draft','Duplicate','Duplicate','Changed'].map((title,i)=>({...target,window_id:83+i,title}))}};
    if (job.args.window_id!==target.window_id)return {data:{...data,window_title:'Wrong'}};
  });
  const result=await execute('window_status',{window_titles:['Draft','Duplicate','Missing','Changed']});
  assert.deepEqual(result.details.results.map(r=>r.state),['observed','ambiguous','missing','changed']);
  assert.deepEqual(result.details.results[0].labels,['尚未完成','57%']);
  assert.deepEqual(jobs.map(j=>j.tool),['list_windows','get_window_state','get_window_state']);
  assert.equal(jobs.length,3);
  assert.ok(jobs.slice(1).every(j=>j.args.include_screenshot===false));
});

test('a single failed step is an error even when the transport was successful',async()=>{
  const {execute}=scenario(row,()=>({data:{steps:[{ok:false}]}}));
  assert.equal((await execute('run_steps',{...target,steps:[{click:{name:'Save'}}]})).isError,true);
});
test('a field auto-filled after editing its sibling is never overwritten',async()=>{
  const rows=row+'\n- [2] Edit "City" [actions=[set_value]]';
  const {jobs,execute}=scenario(rows,(_,calls,data)=>calls.length===3 ?
    {data:{...data,tree_markdown:same+'\n- [2] Edit "City" [value="other" actions=[set_value]]'}}:undefined);
  const r=await execute('window_form',{...form,fields:[field,{name:'City',value:'Any'}]});
  assert.equal(r.isError,true);
  assert.deepEqual(jobs.map(j=>j.tool),['get_window_state','run_steps','get_window_state']);
});
test('status keeps a valid result when another window disappears before inspection',async()=>{
  const {execute}=scenario('- Text "下载中"',job=>job.tool==='list_windows' ?
    {data:{windows:[{...other,title:'Gone'},{...target,title:'Draft'}]}} :
    job.args.window_id===other.window_id ? {isError:true}:undefined);
  const r=await execute('window_status',{window_titles:['Gone','Draft']});
  assert.deepEqual(r.details.results.map(v=>v.state),['unavailable','observed']);
});
test('Windows registered agent will not substitute a system browser when disconnected',async()=>{
  const hooks={};let opened=0;
  const factory=registerAppBrowserLifecycle({on:(name,fn)=>hooks[name]=fn},{environment:{},memoryFile:'',systemBrowser:true,systemOpener:()=>opened++});
  try {
    const r=await factory({sessionKey:'s'}).execute('x',{action:'open',url:'https://example.test/'});
    assert.equal(r.isError,true);
    assert.equal(opened,0);
    assert.ok(hooks.before_tool_call({toolName:'browser'}).block);
  } finally {await hooks.gateway_stop();}
});

test('browser forms reject ambiguous fields and repeated writes before submitting anything',()=>{
  const memory=new BrowserSiteMemory({file:''});
  const trail=memory.trail('isolated');
  trail.elements=[{name:'City',role:'textbox',ref:'a'},{name:'City',role:'textbox',ref:'b'}];
  assert.throws(()=>memory.fillSteps('isolated',{City:'x'}),/重名/);
  trail.elements.pop();
  assert.throws(()=>memory.fillSteps('isolated',[{name:'City',value:'x'},{name:'city',value:'y'}]),/重复/);
  trail.elements[0].protected=true;
  assert.throws(()=>memory.fillSteps('isolated',{City:'x'}),/本人/);
});
test('dates and links keep literal evidence and do not click, submit, or follow redirected content',async t=>{
  const servers=new AppBrowserServers({environment:{PINKIE_BROWSER_DESK:'1'},memoryFile:'',systemBrowser:true});
  t.after(()=>servers.dispose());
  const tool=createAppBrowserTool({sessionKey:'agent:main:fixture'},{servers});
  const url='https://site.test/events';
  const data={tabId:'x',url,text:'报名截止：2028年2月29日 09:30\n错误日期 2027-02-29，13月35日\n票价 12.30，v1.2.3\n周四 25:91\n年末 12月31日，1月1日\n3/4',
    elements:[{role:'link',name:'资料',ref:'a'},{role:'link',name:'资料',ref:'b'},{role:'link',name:'hidden',hidden:true,ref:'c'},
      {role:'link',name:'offscreen',inViewport:false,ref:'d'},{role:'link',name:'not public',visible:false,ref:'e'}]};
  const calls=[];
  servers.request=async(action,params)=>{
    assert.equal(params.focus,false);
    calls.push(action);return {ok:true,result:data};
  };
  const run=async template=>(await tool.execute('test',{action:'fast',template,url})).details.pages[0];
  const dates=await run('dates');
  assert.deepEqual(dates.evidence.dates.map(d=>d.literal),['2028年2月29日','09:30','周四','12月31日','1月1日']);
  const links=await run('links');
  assert.deepEqual(links.evidence.links.map(l=>l.ref),['a','b']);
  assert.deepEqual(links.evidence.ambiguous,['资料']);
  data.url='https://other.test/page';
  assert.equal((await run('links')).ok,false);
  data.url=url; data.text='验证码';
  assert.equal((await run('dates')).handoff,true);
  assert.deepEqual(calls,['tab','tab','tab','tab']);
});

test('relay after pause requires new observations of all three windows',async t=>{
  const {live,halo,say}=fixture();t.after(()=>halo.close());
  await live.gate('computer',read,'s','init');
  say('visible');say('pause');say('resume');
  const source={...other,window_title:'source'},via={...other,window_id:85,window_title:'via'};
  const params={action:'window_relay',arguments:{...target,window_title:'target',source,via}};
  for(const args of [params.arguments,source,via]){
    assert.match(await live.gate('computer',params,'s','relay'),/重新查看/);
    const check={action:'get_window_state',arguments:args};
    await live.gate('computer',check,'s','fresh');
    live.finished('computer','s',check,true,{observed:{pid:args.pid,window_id:args.window_id,title:args.window_title}},'fresh');
  }
  assert.equal(await live.gate('computer',params,'s','relay'),undefined);
});

test('window_form: one pinned target even when another window has the same title; no next edit on any drift',async()=>{
  const city='- [2] Edit "City" [actions=[set_value]]';
  const note='- [3] Edit "Note" [value="kept" actions=[set_value]]';
  const fields=[field,{name:'City',value:'here'},{name:'Note',value:'kept'}];
  for(const mode of ['same-title','rename','changed','erased','lost','autofill','ok']){
    const {jobs,execute}=scenario([row,city,note].join('\n'),(job,calls,data)=>{
      if(job.tool==='run_steps'&&mode==='lost')return {data:{}};
      if(job.tool!=='get_window_state'||calls.length<3)return;
      const populated=city.replace('actions=', 'value="here" actions=');
      if(mode==='same-title')data.window_id=other.window_id;
      if(mode==='rename')data.window_title='Different';
      data.tree_markdown=[same,mode==='autofill'||calls.length>=5?populated:city,
        mode==='erased'?note.replace('value="kept" ',''):mode==='changed'?note.replace('kept','changed'):note].join('\n');
      return {data};
    });
    const result=await execute('window_form',{...form,fields});
    assert.equal(result.isError,!['ok','autofill'].includes(mode),mode);
    assert.equal(jobs.filter(j=>j.tool==='run_steps').length,mode==='ok'?2:1,mode);
    assert.ok(jobs.every(j=>j.args.pid===target.pid&&j.args.window_id===target.window_id&&
      (j.tool==='run_steps'?j.args.foreground_fallback===false:j.args.include_screenshot===false)));
    if(!result.isError)assert.equal(result.details.verified,3);
    if(mode==='lost')assert.match(result.details.error,/不重复/);
  }
});
test('window_form: reject protected IDs, unreadable values and duplicated element tokens before editing',async()=>{
  for(const tree of [row.replace('actions','id=secret actions'),row.replace('actions','value=unknown actions'),
    row+'\n- [1] Edit "Other" [actions=[set_value]]']){
    const {jobs,execute}=scenario(tree);
    assert.equal((await execute('window_form',form)).isError,true);
    assert.equal(jobs.length,1);
  }
});

test('A14: metadata stays dark and a single session can return from browser to desktop without stale pointer state',async t=>{
  const {live,halo,lines,say}=fixture();
  t.after(()=>halo.close());
  const meta=async()=>{
    for(const action of ['list_tools','describe_tool','get_guide','control_profile','chat_sheet','sheet_drafts','sheet_compare','sheet_move','sheet_fill'])
      assert.equal(await live.gate('computer',{action},'s'),undefined);
    for(const op of ['flows','save_flow','delete_flow'])
      assert.equal(await live.gate('computer_flow',{do:op},'s'),undefined);
  };
  await meta();
  await live.gate('app_browser',{action:'open'},'s');
  assert.deepEqual(lines,[]);
  await live.gate('computer',read,'s','first');
  say('visible');say('point 8 9');
  assert.deepEqual(halo.position,{x:8,y:9});
  await meta();
  assert.deepEqual(lines,['hold','stage reading']);
  await live.gate('app_browser',{action:'snapshot',tabId:'a'},'s','web');
  assert.equal(halo.held,false);
  assert.equal(halo.position,null);
  live.finished('computer','s',read,true,null,'first');
  await meta();
  await live.gate('computer',read,'s','next');
  say('visible');
  assert.equal(halo.held,true);
  assert.equal(halo.position,null);
  live.turnEnded('s');
  assert.deepEqual(lines,['hold','stage reading','release','hold','stage reading','release']);
});

test('pausing survives agent end, delayed receipt, second failed read and a different pinned handle',async t=>{
  const {live,halo,say}=fixture();
  t.after(()=>halo.close());
  const gate=(p,id)=>live.gate('computer',p,'s',id);
  const finish=(id,ok=true,which=target)=>live.finished('computer','s',read,ok,
    {observed:{...which,snapshot:'s',capture:7}},id);
  await gate(read,'old');
  say('visible');say('pause');
  live.turnEnded('s');say('resume');
  finish('old');
  assert.match(await gate(click,'before'),/重新查看/);
  await gate(read,'one');finish('one');
  await gate(read,'two');
  assert.match(await gate(click,'mid'),/重新查看/);
  finish('two',false);
  assert.match(await gate(click,'after'),/重新查看/);
  await gate(read,'three');finish('three',true,other);
  assert.match(await gate(click,'swap'),/重新查看/);
  await gate(read,'four');finish('four');
  assert.equal(await gate(click,'verified'),undefined);
  live.finished('computer','s',click,true,{},'verified');
  live.turnEnded('s');
  assert.equal(await gate(click,'next'),undefined);
});
test('disabled HUD, delayed visibility, crash and stale renderer signals cannot enable a write',async t=>{
  const children=[];
  const halo=createHalo({platform:'win32',launch:()=>{
    const p=Object.assign(new EventEmitter(),{stdin:new PassThrough(),stdout:new PassThrough(),stderr:new PassThrough()});
    children.push(p);return p;
  }});
  t.after(()=>halo.close());
  const disabled=createHalo({platform:'unavailable',launch:()=>assert.fail()});
  const broken=createHalo({platform:'win32',launch:()=>{throw Error('boot failed');}});
  for(const candidate of [disabled,broken,halo]){
    let sent=0;
    const worker=startWorker({root:'fake',pointer:true,holdBetweenCalls:false,halo:candidate,
      forkImpl:()=>Object.assign(new EventEmitter(),{kill(){},send(){sent++;}})});
    await assert.rejects(worker.run({op:'tool',tool:'click',args:target},{timeoutMs:35}),/提示边框/);
    assert.equal(sent,0);
    worker.stop();
  }
  const old=children[0];
  halo.close();halo.acquire('next');
  const next=children[1];
  old.stdout.write('ready\nvisible\nresume\n');
  assert.equal(halo.ready,false);
  next.stdout.write('ready\nvisible\npause\n');
  assert.equal(halo.paused,true);
  old.stdout.write('resume\n');
  assert.equal(halo.paused,true);
  next.stdout.write('resume\n');
  assert.equal(halo.paused,false);
});

test('an interrupted relay shows only a waiting frame after local pause or phone hand-back',async t=>{
  for(const phase of ['pause','handoff']){
    const {halo,say}=fixture();t.after(()=>halo.close());
    const live=createLiveScreen({halo,worker:{async run(job){
      assert.ok(job.op==='encode'&&job.waiting&&job.source==='window');
      return {data:'waiting',hash:'wait',source:'window'};
    }}});
    await live.gate('computer',{action:'window_relay'},'s','call');
    const relay=live.beginRelay('s','call');
    relay.show('via',target);
    if(phase==='pause'){say('visible');say('pause');}
    else {
      live.control({action:'take'},{who:'owner'});
      live.control({action:'release'},{who:'owner'});
    }
    relay.show('destination',other);
    relay.end(false);
    const frame=await live.frame({source:'desktop'},{who:'observer'});
    assert.equal(frame.data,'waiting');
    assert.equal(frame.source,'window');
  }
});

test('adaptive forms plan from actual controls without content, guessing or changing bindings mid-write',async()=>{
  const first={name:'旧标题',aliases:['Subject'],value:'local'};
  const city={name:'Town',aliases:['City'],value:'here'};
  const fields=[first,city];
  const params={...form,fields};
  const town='- [2] Edit "City" [actions=[set_value]]';
  const {jobs,execute}=scenario(row+'\n'+town,(_,calls,data)=>calls.length===3?
    {data:{...data,tree_markdown:same+'\n'+town.replace('City','Town')}}:undefined);
  const result=await execute('window_form',params);
  assert.equal(result.isError,true);
  assert.deepEqual([result.details.reason,result.details.fieldIndex,result.details.unconfirmedIndex],['changed',2,1]);
  assert.deepEqual(jobs.map(j=>j.tool),['get_window_state','run_steps','get_window_state']);
  const f=scenario(same+'\n'+town);
  const plan=await f.execute('window_form',{...params,preview_only:true});
  assert.deepEqual(plan.details.plan.map(r=>r.state),['same','empty']);
  assert.doesNotMatch(JSON.stringify([plan,result]),/Subject|local|Town|City|here/);
  assert.equal(f.jobs.length,1);
  for(const patch of [{preview_only:'true'},{fields:[first,{...city,aliases:['Subject']}]},
      {fields:[{...first,aliases:['密码']}]},{fields:[{...first,aliases:['a','b','c','d']}]},
      {fields:[{...first,aliases:'B'}]},{fields:[{...first,submit:true}]}]){
    const invalid=scenario(row);
    assert.equal((await invalid.execute('window_form',{...params,...patch})).isError,true);
    assert.equal(invalid.jobs.length,0);
  }
  const protectedLabel=scenario(row.replace('Subject','银行卡号').replace('actions=','id=Subject actions='));
  assert.equal((await protectedLabel.execute('window_form',form)).details.reason,'unsupported');
  for(const planner of [deskHintBlock,phonePlaybookBlock]){
    const hint=planner('帮我在新版桌面软件里填表',{platform:'win32',isPhone:true,store:{list:()=>{throw Error('no old recipes');}}});
    assert.match(hint,/preview_only:true/);
    assert.doesNotMatch(hint,/run_flow/);
  }
});

test('unconfirmed receipts stop busy feedback, update phone without leaking values, and ignore late duplicates',async t=>{
  const {live,lines,halo}=fixture();t.after(()=>halo.close());
  const ctx={who:'phone'};
  for(const [i,details] of [
    {state:'timeout'}, {state:'stop_label'}, {state:'ambiguous'},
    {verification:'unconfirmed'}, {saveState:'unconfirmed'}, {mayHaveExecuted:true}
  ].entries()){
    const request={action:i<3?'window_wait':'run_steps',arguments:{...target,steps:[]}};
    const id='receipt-'+i;
    assert.equal(await live.gate('computer',request,'s',id),undefined);
    const before=await live.status({},ctx);
    live.finished('computer','s',request,true,{...details,labels:['private-result']},id);
    const after=await live.status({},ctx);
    assert.notEqual(after.rev,before.rev);
    assert.match(after.working.step,/核对/);
    assert.ok(!JSON.stringify(after).includes('private-result'));
    assert.equal(lines.at(-1),'stage blocked');
    live.finished('computer','s',request,true,{state:'appeared'},id);
    assert.equal(lines.at(-1),'stage blocked');
    assert.deepEqual(await live.status({},ctx),after);
  }
  const wait={action:'window_wait'};
  for(const state of ['appeared','already_present']){
    await live.gate('computer',wait,'s',state);
    live.finished('computer','s',wait,true,{state},state);
    assert.equal(lines.at(-1),'stage thinking');
  }
  await live.gate('read',{},'s','helper-1');
  await live.gate('read',{},'s','helper-2');
  live.finished('read','s',{},false,{},'helper-1');
  assert.equal(lines.at(-1),'stage calling');
  live.finished('read','s',{},true,{},'helper-2');
  assert.equal(lines.at(-1),'stage blocked');
});

test('a provider placeholder during window_wait keeps the same elapsed stage through its single retry',async t=>{
  const {halo,live,lines,say}=fixture();t.after(()=>halo.close());
  const sent=[];
  const child=Object.assign(new EventEmitter(),{kill(){},send(job){
    sent.push(job);
    const tree=sent.length===1?"(The UIA provider for hwnd 0x53, class 'Wpf', did not answer. Refresh the window state for controls.)":'- Text "Ready"';
    this.emit('message',{id:job.id,result:{data:{...target,window_title:'Fixture',snapshot_id:'lab',tree_markdown:tree}}});
  }});
  const worker=startWorker({root:'test',pointer:true,holdBetweenCalls:false,halo,forkImpl:()=>child});
  t.after(()=>worker.stop());
  const tool=createCuaComputerTool({},undefined,{},worker);
  const params={action:'window_wait',arguments:{...target,window_title:'Fixture',expect_labels:['Ready'],wait_ms:1500}};
  await live.gate('computer',params,'s','id');
  say('visible');
  const r=await tool.execute('id',params);
  assert.equal(r.details.state,'already_present',r.details.error);
  assert.equal(sent.length,2);
  assert.ok(sent.every(m=>m.tool==='get_window_state' && m.args.include_screenshot===false));
  assert.deepEqual(lines,['hold','stage waiting']);
});

// 碧琪自己的鼠标键盘走 computer_flow：打开软件、点、打字、按键，都发给指定窗口。
const desktopOf=(windows,replies={})=>{
  const jobs=[];
  let list=windows;
  return {jobs,async run(job){
    jobs.push(job);
    if(job.tool==='list_windows')return {data:{windows:list}};
    if(replies[job.tool])return replies[job.tool];
    if(job.tool==='launch_app'){
      list=[...list,{pid:7,window_id:70,title:'无标题 - 记事本'}];
      return {data:{pid:7,windows:[{window_id:70,title:'无标题 - 记事本'}]}};
    }
    return {data:{}};
  }};
};
const userDoc={pid:1,window_id:10,title:'用户的文档 - 记事本'};
const inputs=driver=>driver.jobs.filter(job=>!['list_windows','launch_app'].includes(job.tool));

test('computer_flow types and presses keys in the app it just opened, never in the user window',async()=>{
  const driver=desktopOf([userDoc]);
  const {results}=await runSteps([{op:'open_app',name:'记事本'},{op:'wait_window',window:'记事本'},
    {op:'type',text:'到家了'},{op:'keys',keys:'ctrl+s enter'},{op:'click',x:12,y:34}],{platform:'win32',driver});
  assert.deepEqual(results.map(r=>r.ok),[true,true,true,true,true],JSON.stringify(results));
  assert.deepEqual(inputs(driver).map(({tool,args})=>[tool,args.text??args.keys??args.key??[args.x,args.y]]),
    [['type_text','到家了'],['hotkey',['ctrl','s']],['press_key','enter'],['click',[12,34]]]);
  assert.ok(inputs(driver).every(({args})=>args.pid===7&&args.window_id===70&&args.delivery_mode==='background'));
});

test('computer_flow keyboard and mouse without a named window are refused before anything is sent',async()=>{
  for(const step of [{op:'type',text:'x'},{op:'keys',keys:'enter'},{op:'click',x:1,y:2}]){
    const driver=desktopOf([userDoc]);
    await assert.rejects(runSteps([{op:'windows'},step],{platform:'win32',driver}),/没指明窗口/);
    assert.equal(driver.jobs.length,0);
  }
});

test('computer_flow keeps the login and payment stop for her keyboard',async()=>{
  const driver=desktopOf([{pid:2,window_id:20,title:'付款确认'}]);
  const {results}=await runSteps([{op:'type',window:'付款确认',text:'1'}],{platform:'win32',driver});
  assert.equal(results[0].ok,false);assert.match(results[0].error,/敏感/);
  assert.equal(inputs(driver).length,0);
});

test('a key the background driver cannot deliver is reported as such and the tail never runs',async()=>{
  const driver=desktopOf([userDoc],{hotkey:{isError:true,text:'background_unavailable: posted modifiers are ignored'}});
  const {results}=await runSteps([{op:'keys',window:userDoc.title,keys:'ctrl+z'},{op:'type',text:'后面的'}],{platform:'win32',driver});
  assert.equal(results.length,1);assert.match(results[0].error,/系统限制/);
  assert.deepEqual(inputs(driver).map(job=>job.tool),['hotkey']);
});

test('a window screenshot comes back as a picture she can aim at, and reaches the model',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'own-input-')),old=process.env.PINKIE_STATE_ROOT;
  process.env.PINKIE_STATE_ROOT=dir;
  t.after(()=>{if(old===undefined)delete process.env.PINKIE_STATE_ROOT;else process.env.PINKIE_STATE_ROOT=old;fs.rmSync(dir,{recursive:true,force:true});});
  const picture={data:Buffer.from('png').toString('base64'),mimeType:'image/png'};
  const driver=desktopOf([userDoc],{get_window_state:{data:{pid:1,window_id:10},images:[picture]}});
  const outcome=await runSteps([{op:'screenshot',window:userDoc.title}],{platform:'win32',driver});
  assert.equal(fs.readFileSync(outcome.results[0].path,'utf8'),'png');
  assert.deepEqual(outcome.results[0].observed,{pid:1,window_id:10});
  const tool=createDeskTool({}, {platform:'win32',runner:async()=>outcome});
  const reply=await tool.execute('x',{steps:[{op:'screenshot',window:userDoc.title}]});
  assert.deepEqual(reply.content[1],{type:'image',...picture});
});

test('Mac: keys go to the chosen app through CuaDriver, not to whatever the user is using',t=>{
  assert.deepEqual(driverPress('cmd+s',5),{tool:'hotkey',args:{pid:5,keys:['cmd','s']}});
  assert.deepEqual(driverPress('enter',5),{tool:'press_key',args:{pid:5,key:'return'}});
  assert.deepEqual(driverPress('backspace',5),{tool:'press_key',args:{pid:5,key:'delete'}});
  const old=process.env.OPENCLAW_CUA_DRIVER_ENDPOINT;
  t.after(()=>{if(old===undefined)delete process.env.OPENCLAW_CUA_DRIVER_ENDPOINT;else process.env.OPENCLAW_CUA_DRIVER_ENDPOINT=old;});
  const binaryPath=path.resolve('cua-driver'),socketPath=path.resolve('cua.sock'),calls=[];
  process.env.OPENCLAW_CUA_DRIVER_ENDPOINT=JSON.stringify({binaryPath,socketPath});
  macDriver('type_text',{pid:5,text:'好'},(...args)=>{calls.push(args);return '{}';});
  assert.deepEqual(calls,[[binaryPath,['call','type_text','{"pid":5,"text":"好"}','--socket',socketPath,'--json']]]);
  assert.throws(()=>macDriver('press_key',{pid:5,key:'a'},()=>'{"code":"no_window","detail":"gone","tool":"press_key"}'),/没有确认成功/);
  delete process.env.OPENCLAW_CUA_DRIVER_ENDPOINT;
  assert.throws(()=>macDriver('type_text',{pid:5,text:'x'},()=>assert.fail()),/没连上/);
});
