import {EventEmitter} from 'node:events';
import {startWorker} from '../services/mode-architecture/live-screen.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {pcDuetEnabled, duetPlan, disablePcDuet} from '../services/mode-architecture/pc-duet.mjs';
import {createCuaComputerTool, startupControlProfile} from '../services/mode-architecture/computer-tool.mjs';
import {createAppBrowserTool} from '../services/mode-architecture/app-browser.mjs';
import {createDeskTool, runSteps, deskHintBlock} from '../services/mode-architecture/desk.mjs';
import {OFFICE_TOOLS, officeBridge} from '../services/mode-architecture/office-bridge.mjs';
import {phonePlaybookBlock, phoneReplyRules} from '../services/mode-architecture/phone-playbooks.mjs';
import {controlPlan, parallelArgs} from '../services/mode-architecture/parallel-control.mjs';
import {fastProperties, runFast} from '../services/mode-architecture/browser-performance.mjs';

function setMode(t, value) {
  const prior=process.env.PINKIE_PC_DUET;
  const set=v=>{ if(v===undefined)delete process.env.PINKIE_PC_DUET; else process.env.PINKIE_PC_DUET=v; };
  set(value);
  t.after(()=>set(prior));
}
const target={pid:42,window_id:7};
const store={list:()=>[]};
const ctx={isPhone:true,platform:'win32',store};
const read=file=>readFileSync(new URL('../'+file,import.meta.url),'utf8');

test('PC Duet ships on; a zero, invalid or unreadable setting turns it off',t=>{
  setMode(t);
  assert.equal(pcDuetEnabled(),true);
  setMode(t,'0');
  assert.equal(pcDuetEnabled(),false);
  for(const value of ['','0','false','true','yes',' 1',1])assert.equal(pcDuetEnabled({PINKIE_PC_DUET:value}),false);
  assert.equal(pcDuetEnabled({get PINKIE_PC_DUET(){throw Error();}}),false);
  assert.equal(pcDuetEnabled({PINKIE_PC_DUET:'1'}),true);
  assert.equal(startupControlProfile({}, {},'win32'),undefined);
  let probes=0;
  assert.equal(duetPlan(()=>++probes),undefined);
  assert.equal(probes,0);
  for(const prompt of ['帮我将网页上的卡片长按拖到右边','把微信的报名.txt整理成Excel表格','找标题里带周报的窗口']){
    for(const hint of [deskHintBlock,phonePlaybookBlock])
      assert.doesNotMatch(hint(prompt,ctx),/window_find|window_drag|holdMs|chat_sheet|只在后台操作/);
  }
});

test('switched off, the desktop uses the single SDK call and blocks window tools but keeps the mouse',async t=>{
  setMode(t,'0');
  const jobs=[];
  const driver={async run(job){jobs.push(job);return {text:'OK'};}};
  const tool=createCuaComputerTool({},undefined,{},driver);
  assert.doesNotMatch(tool.description,/window_find|window_relay|sheet_drafts|chat_sheet|control_profile|只在后台操作/);
  for(const action of ['control_profile','window_drag','window_hold_drag','window_transfer','window_form',
    'window_relay','window_find','window_probe','window_match',...OFFICE_TOOLS]){
    const r=await tool.execute('t',{action,arguments:target});
    assert.ok(r.isError,action);
    assert.match(r.details.error,/未开启/);
  }
  for(const step of [{scroll:{}},{tool:'drag',args:{}}]){
    const r=await tool.execute('t',{action:'run_steps',arguments:{...target,steps:[{click:{}},step]}});
    assert.ok(r.isError,'a gesture without a direction or points is never sent');
  }
  assert.equal(jobs.length,0);
  assert.equal((await officeBridge({action:'sheet_drafts'})).ok,false);
  assert.equal((await tool.execute('r',{action:'list_windows'})).isError,false);
  assert.equal((await tool.execute('w',{action:'run_steps',arguments:{...target,steps:[{click:{}},{click:{}}]}})).isError,false);
  assert.equal(jobs.length,2);
  assert.equal(jobs[1].args.steps.length,2);
  assert.equal(jobs[1].args.foreground_fallback,false);
});

test('default refuses saved writes, clipboard and arbitrary screenshot destinations before dispatch',async t=>{
  setMode(t,'0');
  const flow={platform:'win32',steps:[{op:'ui_click',name:'确认',window:'窗口'}]};
  let mutations=0;
  const tool=createDeskTool({}, {platform:'win32',store:{get:()=>flow,mark:()=>mutations++,save:()=>mutations++},runner:assert.fail});
  assert.ok((await tool.execute('x',{do:'run_flow',name:'saved'})).isError);
  assert.ok((await tool.execute('x',{do:'save_flow',name:'saved',steps:flow.steps})).isError);
  assert.equal(mutations,0,'turning experiments off must not flag or overwrite an existing flow');
  for (const step of [{op:'clipboard_get'},{op:'screenshot',path:'private.png'},{op:'ui_set',name:'a',window:'b',value:'c'}])
    await assert.rejects(runSteps([step],{platform:'win32',runner:()=>{throw Error('dispatched');}}),/专用目录|未开启|剪贴板/);
});

test('switched off, browser hold, batch prefixes and fast draft are refused before requests',async t=>{
  setMode(t,'0');
  const calls=[];
  const tool=createAppBrowserTool({sessionKey:'agent:main:test'},{servers:{request(...args){calls.push(args);}}});
  assert.equal(tool.parameters.properties.holdMs,undefined);
  assert.equal(fastProperties('webkit').template.enum.includes('draft'),false);
  const drag={action:'drag',selector:'#a',toSelector:'#b',holdMs:500};
  for(const p of [drag,{action:'batch',steps:[{action:'click',selector:'button'},drag]}])
    assert.match(JSON.stringify(await tool.execute('x',p)),/未开启/);
  await assert.rejects(runFast({template:'draft'},{request:assert.fail}),/未开启/);
  assert.equal(calls.length,0);
});

test('failed discovery returns to normal planning, failed SDK enumeration to read-only Windows reader',async t=>{
  setMode(t,'1');
  const prompt='找标题里带周报的窗口';
  assert.equal(controlPlan(prompt,'win32').kind,'desktop');
  assert.equal(controlPlan(prompt,'win32',{inspect(){throw Error('offline');}}),undefined);
  const driver={run:async()=>{throw Object.assign(Error('offline'),{code:'EPIPE'});}};
  let reads=0;
  const options={platform:'win32',driver,readWindows:async()=>{reads++;return {results:[{op:'windows',ok:true}]};}};
  assert.ok((await runSteps([{op:'windows'}],options)).results[0].ok);
  assert.equal(reads,1);
  const write=await runSteps([{op:'ui_click',window:'Form',name:'Confirm'}],options);
  assert.equal(write.results[0].ok,false);
  assert.equal(reads,1);
  await assert.rejects(runSteps([{op:'windows'}],{...options,signal:AbortSignal.abort()}));
  assert.equal(reads,1);
});

test('opt-in never replays an uncertain write or accepts a sensitive window or payment button',async t=>{
  setMode(t,'1');
  let attempts=0;
  const tool=createCuaComputerTool({},undefined,{}, {async run(){attempts++;throw Error('lost receipt');}});
  assert.ok((await tool.execute('x',{action:'click',arguments:target})).isError);
  assert.equal(attempts,1);
  for(const window_title of ['Windows Security','付款确认','验证码'])assert.throws(()=>parallelArgs('click',{...target,window_title}),/敏感/);
  const press=async name=>{
    const jobs=[];
    const driver={async run(job){
      jobs.push(job.tool);
      return {data:{...target,title:'Form',windows:[{...target,title:'Form'}],snapshot_id:'s',tree_markdown:`- [1] Button "${name}" [actions=[invoke]]`}};
    }};
    return {result:(await runSteps([{op:'ui_click',window:'Form',name}],{platform:'win32',driver})).results[0],jobs};
  };
  const pay=await press('确认付款');
  assert.equal(pay.result.ok,false);
  assert.deepEqual(pay.jobs,['list_windows','get_window_state']);
  // 发送和她用 computer 点同一个按钮一样放行，要不要先问按【授权】来。
  const send=await press('发送');
  assert.equal(send.result.ok,true);
  assert.deepEqual(send.jobs,['list_windows','get_window_state','click']);
});

test('phone direct and dedicated routes combine short answers with target checks',t=>{
  setMode(t,'1');
  assert.match(phoneReplyRules(),/第一句就是结论/);
  for(const prompt of ['打开电脑软件查看 QQ 未读','找标题里带周报的窗口','把微信的报名.txt整理成Excel表格']){
    const text=phonePlaybookBlock(prompt,ctx);
    assert.match(text,/直接调用工具开工/);
    assert.doesNotMatch(text,/先发一句|先一句话|边读边给|边回复边执行|先用一句话说明/);
  }
});

test('runtime lists carry both sides exactly once and exclude driver labs and cloud fixtures',()=>{
  for(const path of ['services/mode-architecture/setup.py','installer/macos/apply-theme.sh']){
    const src=read(path);
    for(const name of ['phone-todos.mjs','parallel-control.mjs','pc-duet.mjs','office-bridge.mjs','office-sheet.ps1','relay-checkpoints.mjs'])
      assert.equal(src.split(name).length,2,path+' '+name);
    assert.doesNotMatch(src,/live-driver|tests[\\/]fixtures|cloud-input|duet-fixture/);
  }
  const win=read('build-win.ps1').replaceAll('\\','/');
  const mac=read('desktop/macos/build.sh');
  for(const line of (win+'\n'+mac).split(/\r?\n/).filter(l=>/--add-data|--add-binary|Copy-Item|^\s*(cp|rsync)\s/.test(l)))
    assert.doesNotMatch(line,/(?:tools\/live-driver|tests\/fixtures|(?:^|[\/"'])tools(?:[\/]\*)?["';\s]|(?:^|[\/"'])tests(?:[\/]\*)?["';\s])/i,line);
  for(const f of ['cloud-input.ps1','cloud-display.ps1','cloud-visual.mjs','cloud-drag.mjs']){
    const first=read('tools/live-driver/'+f).split('\n')[0];
    assert.match(first,/GITHUB_ACTIONS.*true.*RUNNER_ENVIRONMENT.*github-hosted.*throw/);
  }
  for(const file of ['CloudInput.cs','CloudDisplay.cs'])
    assert.match(read('tools/live-driver/'+file),/void Run\([^\n]+\{\s*.*GITHUB_ACTIONS.*true.*RUNNER_ENVIRONMENT.*github-hosted/);
});

test('development instructions contain no workstation or scratch paths',()=>{
  for(const file of ['HANDOFF.md','REPORT.md','progress/PC-DUET.md'])
    assert.doesNotMatch(read('briefs/pc-duet-1227/'+file),/\b[A-Z]:[\\/](?:Users|Projects|Temp)[\\/]|new-chat[\\/]work|[\\/]Users[\\/]\d+[\\/]/i);
});

test('PowerShell 5.1 scripts and copies have one BOM, including offline and hosted fixtures',()=>{
  for(const path of ['services/mode-architecture/office-sheet.ps1',...['duet-drag','duet-hold','duet-offices'].map(n=>'tests/fixtures/'+n+'.ps1'),
    ...['duet-fixture','duet-track','cloud-display','cloud-input'].map(n=>'tools/live-driver/'+n+'.ps1')])
    assert.match(read(path),/^\uFEFF[^\uFEFF]/,path);
  for (const file of ['tools/live-driver/duet-human.mjs','tests/fixtures/duet-offices.mjs'])
    assert.doesNotMatch(read(file),/\\ufeff'\+(?:fs\.)?readFileSync\(new URL\('\.\/duet-/);
});

test('unexpected driver exit disables all experiments for this process, preserving old reads',async t=>{
  setMode(t,'1');
  const proc=new EventEmitter();
  proc.send=()=>queueMicrotask(()=>proc.emit('exit',1));
  proc.kill=()=>{};
  const worker=startWorker({root:'fake',forkImpl:()=>proc,onCrash:disablePcDuet});
  t.after(()=>worker.stop());
  await assert.rejects(worker.run({op:'tool',tool:'list_windows',args:{}}),/意外退出/);
  assert.equal(pcDuetEnabled(),false);
  const calls=[];
  const computer=createCuaComputerTool({},undefined,{}, {async run(job){calls.push(job.tool);return {text:'ready'};}});
  for(const action of ['window_form','scroll','sheet_drafts'])assert.ok((await computer.execute('x',{action,arguments:target})).isError);
  assert.equal((await computer.execute('r',{action:'list_windows'})).isError,false);
  assert.deepEqual(calls,['list_windows']);
});
