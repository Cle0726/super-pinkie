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
