import './fixtures/enable-pc-duet.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {createCuaComputerTool} from '../services/mode-architecture/computer-tool.mjs';
import {controlHint,parallelArgs} from '../services/mode-architecture/parallel-control.mjs';
import {pointerReceipts} from '../services/mode-architecture/windows-halo.mjs';

const target={pid:11,window_id:22};
const path={from_x:12,from_y:48,to_x:188,to_y:61};
const spec={...target,...path,window_title:'Local board',capture_id:'shot-a',expect_label:'Archived'};
function lab(){
  const log=[];
  const fixture={digest:'frame',title:spec.window_title,mode:'ok',afterRead:null,done:false};
  const driver={epoch:1,async run({tool,args}){
    log.push({tool,args});
    if(tool==='drag'){
      assert.equal(args.delivery_mode,'background');
      if(fixture.mode==='lost')throw Error('lost reply');
      if(fixture.mode==='blocked')return {isError:true,text:'background_unavailable'};
      fixture.done=true;
      return {isError:false,text:'Sent, effect not verified'};
    }
    assert.equal(tool,'get_window_state');
    assert.equal(args.window_id,target.window_id);
    const data={...target,snapshot_id:'s',capture_id:spec.capture_id,window_title:fixture.title,
      screenshot_width:250,screenshot_height:100,screenshot_frame_valid:true,
      tree_markdown:'- [1] Text "'+(fixture.done?'Archived':'Ready')+'"',...fixture.override};
    fixture.afterRead?.();
    return {isError:false,data,images:args.include_screenshot?[{data:fixture.digest,mimeType:'image/jpeg'}]:[]};
  }};
  const make=key=>createCuaComputerTool({sessionKey:key},undefined,{},driver);
  const tool=make('alpha');
  return {fixture,log,driver,
    read:()=>tool.execute('inspect',{action:'get_window_state',arguments:{...target,include_screenshot:true}}),
    move:(patch={},other=false,signal)=>(other?make('beta'):tool).execute('drag',{action:'window_drag',arguments:{...spec,...patch}},signal)};
}

test('new frame, same owner and exact new label: one held drag, no retry with consumed frame',async()=>{
  const {read,move,log}=lab();
  assert.ok((await move()).isError);
  assert.ok((await read()).content[0].text.includes('capture_id=shot-a'));
  assert.ok((await move({},true)).isError);
  const ok=await move();
  assert.equal(ok.details.verification,'label_seen');
  assert.ok((await move()).isError);
  assert.deepEqual(log.map(e=>e.tool),['get_window_state','get_window_state','drag','get_window_state']);
  assert.deepEqual(log[2].args,{...target,...path,delivery_mode:'background',duration_ms:1200,steps:48});
});
test('bad points, timing, target or stale frame stop before the gesture',async()=>{
  for(const patch of [{from_x:-1},{to_y:100},{from_y:61,from_x:187},{duration_ms:199},{duration_ms:3001},
    {duration_ms:'1200'},{hold_ms:300},{window_id:23},{window_title:'other'},{capture_id:'old'},{modifier:['ctrl']},
    {delivery_mode:'foreground'},{expect_label:'Ready'}]){
    const {read,move,log}=lab();
    await read();
    assert.ok((await move(patch)).isError,JSON.stringify(patch));
    assert.ok(log.every(e=>e.tool==='get_window_state'));
  }
  for(const change of [{title:'switched'},{digest:'different'},{override:{screenshot_width:252}},
    {override:{degraded:true}},{override:{truncated:true}},{override:{screenshot_frame_valid:false}}]){
    const {read,move,log,fixture}=lab();
    await read();
    Object.assign(fixture,change);
    assert.ok((await move()).isError);
    assert.ok(log.every(e=>e.tool==='get_window_state'));
  }
});
test('pause, interruption and already reported state never cause a second write',async()=>{
  for(const kind of ['paused','stale','lost','blocked','duplicate']){
    const {read,move,fixture,log,driver}=lab();
    const abort=new AbortController();
    await read();
    if(kind==='paused')fixture.afterRead=()=>abort.abort();
    if(kind==='stale')driver.epoch++;
    fixture.mode=kind;
    if(kind==='duplicate')fixture.done=true;
    const result=await move({},false,abort.signal);
    assert.ok(result.isError);
    if(['lost','blocked'].includes(kind))assert.equal(result.details.verification,'unconfirmed');
    assert.ok((await move()).isError);
    assert.equal(log.filter(e=>e.tool==='drag').length,['lost','blocked'].includes(kind)?1:0);
  }
});
test('no stationary hold passed to the Windows SDK, even as the last step of a batch',async()=>{
  const {log,driver}=lab();
  const tool=createCuaComputerTool({},undefined,{},driver);
  // 右键拖和带修饰键的拖不在这里拦：发得出去就发，后台做不到的由驱动自己拒绝。
  for(const free of [{button:'right'},{modifier:['shift']}])assert.equal(parallelArgs('drag',{...target,...path,...free}).delivery_mode,'background');
  for(const bad of [{holdMs:800},{hold_ms:800},{durationMs:300},{steps:0}]){
    assert.throws(()=>parallelArgs('drag',{...target,...path,...bad}),/background_unavailable/);
    for(const step of [{tool:'drag',args:{...path,...bad}},{drag:{...path,...bad}},{tool:'drag',...path,...bad}]){
      const result=await tool.execute('a',{action:'run_steps',arguments:{...target,steps:[{click:{element_token:'s:1'}},step]}});
      assert.equal(result.isError,true);
    }
  }
  assert.deepEqual(log,[]);
});
test('routing: hold before dragging only on the embedded web surface; never opt into negated actions',()=>{
  assert.match(controlHint('帮我将网页上的卡片长按拖到右边','win32'),/holdMs/);
  assert.match(controlHint('在桌面软件拖动卡片','win32'),/window_drag/);
  assert.doesNotMatch(controlHint('不要拖动网页的项目','win32'),/holdMs/);
  assert.doesNotMatch(controlHint('只读查看桌面软件，别拖动','win32'),/window_drag/);
});
test('only the final position in a complete Windows path is a drag endpoint',()=>{
  const text='Posted drag from window-pixel (2, 3) → (4, 5), screen (-50, 12) → (700, -18) in 1200ms / 48 steps.';
  const [r]=pointerReceipts('drag',path,{text});
  assert.deepEqual(r,{kind:'drag',position:{x:700,y:-18}});
  assert.equal(pointerReceipts('drag',path,{text:'screen (50, 12) → (700,'})[0].position,null);
  assert.deepEqual(pointerReceipts('drag',path,{text,isError:true}),[]);
  assert.deepEqual(pointerReceipts('run_steps',{steps:[{tool:'drag',args:path}]},{data:{steps:[{ok:true,tool:'drag',message:text}]}}),[r]);
});

const offerKey='PinkieHold1:archive:'+'d'.repeat(32)+':';
const controlsFor=(key,phase)=>[
  '- Text "'+key+phase+'"',
  ...['press','move','drop'].map((name,i)=>'- ['+i+'] Button "'+key+name+'" [actions=[invoke]]')
].join('\n');
const hold={...spec,route:'archive',hold_ms:250};
for(const name of Object.keys(path))delete hold[name];
test('long press cannot silently become a normal drag on unpaired, stale or ambiguous windows',async()=>{
  for(const fault of ['absent','missing','stale','duplicate','mixed','title','expired','already','duration']){
    const {fixture,read,log,driver}=lab();
    const tool=createCuaComputerTool({sessionKey:'alpha'},undefined,{},driver);
    const text=controlsFor(offerKey,'ready');
    fixture.override={tree_markdown:fault==='absent'?'- Text "Ready"':text};
    await read();
    const args={...hold};
    if(fault==='missing')fixture.override.tree_markdown=text.split('\n').slice(0,-1).join('\n');
    if(fault==='stale')fixture.override.tree_markdown=text.replaceAll('dddd','1111');
    if(fault==='duplicate')fixture.override.tree_markdown=text+'\n'+text;
    if(fault==='mixed')args.from_x=10;
    if(fault==='title')args.window_title='another';
    if(fault==='expired')driver.epoch++;
    if(fault==='already')fixture.override.tree_markdown+='\n- Text "Archived"';
    if(fault==='duration')args.hold_ms=3200;
    assert.ok((await tool.execute('x',{action:'window_hold_drag',arguments:args})).isError,fault);
    assert.ok(log.every(job=>job.tool==='get_window_state'),fault);
  }
});
test('a lost press receipt cannot trigger movement, click fallback, or reuse of a screenshot',async()=>{
  const {fixture,read,log,driver}=lab();
  const tool=createCuaComputerTool({sessionKey:'alpha'},undefined,{},driver);
  fixture.override={tree_markdown:controlsFor(offerKey,'ready')};
  await read();
  const before=driver.run;
  driver.run=async job=>{
    if(job.tool==='run_steps'){
      log.push(job);
      throw Error('lost receipt');
    }
    return before(job);
  };
  for(let i=0;i<2;i++){
    const result=await tool.execute('hold',{action:'window_hold_drag',arguments:hold});
    assert.ok(result.isError);
    if(!i)assert.equal(result.details.mayHaveExecuted,true);
  }
  assert.deepEqual(log.map(a=>a.tool),['get_window_state','get_window_state','run_steps']);
});
