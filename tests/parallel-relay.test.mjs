import './fixtures/enable-pc-duet.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {createCuaComputerTool} from '../services/mode-architecture/computer-tool.mjs';
import {controlPlan} from '../services/mode-architecture/parallel-control.mjs';

const target=i=>({pid:10+i,window_id:20+i,window_title:'object '+i,field:'字段'});
const params={action:'window_relay',arguments:{source:target(0),via:target(1),...target(2)}};
function fixture(onWrite){
  const data=['活动样例','',''],writes=[],reads=[];
  const controller=new AbortController();
  let seq=0;
  const driver={interruption:controller.signal,async run(job){
    const i=job.args.pid-10;
    assert.ok(i>=0&&i<3);
    if(job.tool==='get_window_state'){
      assert.equal(job.args.include_screenshot,false);
      reads.push(i);
      return {data:{...target(i),snapshot_id:'s'+(++seq),
        tree_markdown:'- [0] Edit "字段" ['+(data[i]?'value="'+data[i]+'" ':'')+'actions=[set_value]]'}};
    }
    assert.equal(job.tool,'run_steps');
    const [step]=job.args.steps;
    assert.equal(job.args.foreground_fallback,false);
    assert.equal(step.args.element_token,'s'+seq+':0');
    assert.equal(reads.at(-1),i);
    assert.equal(data[i],'');
    writes.push(i);
    data[i]=step.args.value;
    await onWrite?.({data,controller});
    return {data:{steps:[{ok:true}]}};
  }};
  const tool=createCuaComputerTool({},undefined,{},driver);
  const go=(args={},top={})=>tool.execute('call',{...params,arguments:{...params.arguments,...args},...top});
  return {go,data,writes,reads};
}
test('one tool call routes, refuses invalid chains without access and skips a verified via cell',async()=>{
  assert.match(controlPlan('把微信草稿转填到WPS，再把内容填到QQ草稿','win32').hint,/window_relay/);
  const f=fixture();
  for(const args of [{via:target(0)},{source:undefined},{field:'验证码'},{via:{...target(1),send:true}},
    {preview_only:1},{foreground_fallback:true},{steps:[]}]){
    assert.equal((await f.go(args)).isError,true);
  }
  assert.equal((await f.go({},{outputFile:'a.txt'})).isError,true);
  assert.equal(f.reads.length,0);
  f.data[1]=f.data[0];
  const done=await f.go();
  assert.equal(done.details.verified,2);
  assert.deepEqual(f.writes,[2]);
  assert.doesNotMatch(JSON.stringify(done),/活动样例/);
});
test('pause, source changes and lost write receipts stop at the middle without replay',async()=>{
  for(const mode of ['pause','source','receipt','cleared','conflict']){
    const f=fixture(({data,controller})=>{
      if(mode==='pause')controller.abort();
      if(mode==='source')data[0]='改动';
      if(mode==='receipt')throw Error('lost');
      if(mode==='cleared')data[1]='';
      if(mode==='conflict')data[2]='用户草稿';
    });
    const result=await f.go();
    assert.equal(result.isError,true,mode);
    assert.equal(result.details.mayHaveExecuted,true);
    assert.deepEqual(f.writes,[1]);
    assert.doesNotMatch(JSON.stringify(result),/改动|活动样例|用户草稿/);
  }
});
test('one desktop lease survives a second concurrent call; no interleaving',async()=>{
  const f=fixture(async()=>{assert.equal((await f.go()).isError,true);});
  assert.equal((await f.go()).details.filled,2);
  assert.deepEqual(f.writes,[1,2]);
});

test('watching a relay: only verified target changes can switch the default phone view; late images discarded',async()=>{
  const {createLiveScreen}=await import('../services/mode-architecture/live-screen.mjs');
  const slow=Promise.withResolvers(),started=Promise.withResolvers();
  const live=createLiveScreen({worker:{async run(job){
    if(job.op==='encode')return {source:'window',hash:'wait',data:'waiting'};
    assert.ok(job.strict&&job.window);
    const id=job.window.pid;
    if(id===10){started.resolve();await slow.promise;}
    if(id===12)throw Error('closed');
    return {source:'window',hash:String(id),data:'image-'+id};
  }}});
  const watch=()=>live.frame({source:'desktop'},{who:'phone'});
  await live.gate('computer',params,'s','tx');
  assert.equal((await watch()).data,'waiting');
  assert.equal(live.beginRelay('other','tx'),undefined);
  assert.equal(live.beginRelay('s','old'),undefined);
  const progress=live.beginRelay('s','tx');
  assert.match(await live.gate('computer',params,'other','tx2'),/正在进行/);
  progress.show('source',target(0));
  const old=watch();await started.promise;
  progress.show('via',target(1));slow.resolve();
  assert.equal((await old).data,'image-11');
  progress.show('destination',target(2));
  assert.equal((await watch()).data,'waiting');
  progress.end(true);
  progress.show('source',target(0));
  assert.equal((await watch()).data,'waiting');
  assert.equal(await live.gate('app_browser',{action:'open'},'s','web'),undefined);
  live.turnEnded('s');
});

test('strict relay frames refuse a vanished window, wrong title or changed chat before any desktop capture',async()=>{
  const {createWorker}=await import('../services/mode-architecture/live-worker.mjs');
  const win={pid:1,window_id:2,window_title:'微信',context_label:'目标'};
  let desktops=0;
  const call=async()=>{desktops++;throw Error('blocked');};
  const run=createWorker({call,photon:{},desktopCapture:async()=>{desktops++;}});
  for(const data of [null,{...win,window_title:'另一个'},{...win,tree_markdown:'- Text "不同会话" [id=ConversationHeader]'}]){
    call.raw=async()=>({data,images:data?[{data:'untrusted'}]:[]});
    await assert.rejects(run({op:'frame',strict:true,window:win}),/未读取桌面/);
  }
  assert.equal(desktops,0);
});
