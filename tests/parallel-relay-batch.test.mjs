import './fixtures/enable-pc-duet.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {createCuaComputerTool} from '../services/mode-architecture/computer-tool.mjs';
import {controlPlan} from '../services/mode-architecture/parallel-control.mjs';

const point=i=>({pid:40+i,window_id:51+i,window_title:'Fixture '+i});
const columns=['from','via','to'];
function fixture(n=2,options={}){
  const mapping=Array.from({length:n},(_,i)=>({from:'来源'+i,via:'中转'+i,to:'目标'+i}));
  const params={...point(2),source:point(0),via:point(1),mapping};
  const cells=[mapping.map((_,i)=>'示例值'+i),Array(n).fill(''),Array(n).fill('')];
  const writes=[],reads=[],updates=[];
  let serial=0;
  const driver={async run(job){
    const role=job.args.pid-40;
    if(job.tool==='get_window_state'){
      reads.push(role);
      const absent=options.onRead?.({role,reads,cells,writes});
      const id='test'+ ++serial;
      const tree=mapping.map((m,i)=>'- ['+i+'] Edit "'+m[columns[role]]+'" ['+
        (cells[role][i]?'value="'+cells[role][i]+'" ':'')+'actions=[set_value]]').filter((_,i)=>i!==absent).join('\n');
      return {data:{...point(role),snapshot_id:id,tree_markdown:tree}};
    }
    assert.equal(job.tool,'run_steps');
    assert.equal(job.args.foreground_fallback,false);
    const step=job.args.steps[0].args;
    const [id,col]=step.element_token.split(':');
    assert.equal(id,'test'+serial);
    assert.equal(reads.at(-1),role);
    assert.equal(cells[role][col],'');
    assert.equal(step.value,cells[0][col]);
    cells[role][col]=step.value;
    writes.push([role,Number(col)]);
    await options.after?.({cells,writes,driver});
    return {data:{steps:[{ok:true}]}};
  }};
  const go=(extra={},sessionKey='s',signal)=>createCuaComputerTool({sessionKey},undefined,{},driver)
    .execute('task',{action:'window_relay',arguments:{...params,...extra}},signal,u=>updates.push(u));
  return {cells,writes,reads,go,mapping,params,updates,driver};
}

test('batch: explicit three-column contract, no duplicate or mixed selectors, no early reads',async()=>{
  const f=fixture();
  const [a,b]=f.mapping;
  for(const mapping of [[],[null],[a,a],Array(9).fill(b),[{from:'a',to:'b'}],
    [{...a,password:'x'}],[{...a,to:'验证码'}],[{...a,from:' blank'}],[a,{...b,via:a.via}]]){
    assert.equal((await f.go({mapping})).isError,true);
  }
  assert.equal((await f.go({field:'one'})).isError,true);
  assert.equal((await f.go({source:{...point(0),field:'one'}})).isError,true);
  assert.equal(f.reads.length,0);
  assert.match(controlPlan('先预检微信经WPS到QQ的接力','win32').hint,/preview_only:true/);
  assert.match(controlPlan('三个窗口接力两个字段','win32').hint,/mapping/);
});

test('eight fields, one preflight per window; skip matches and mirror autofill without overwriting',async()=>{
  const f=fixture(8,{after:({cells,writes})=>{if(writes.length===1)cells[1][7]=cells[0][7];}});
  f.cells[1][0]=f.cells[0][0];f.cells[2][1]=f.cells[0][1];
  const preview=await f.go({preview_only:true});
  assert.equal(preview.details.remaining,14);
  assert.equal(f.reads.length,3);
  assert.equal(f.writes.length,0);
  const result=await f.go();
  assert.equal(result.isError,false,result.details.error);
  assert.deepEqual([result.details.verified,result.details.filled],[16,13]);
  assert.deepEqual(f.cells[0],f.cells[1]);assert.deepEqual(f.cells[0],f.cells[2]);
  assert.deepEqual(f.writes.map(([i])=>i),[1,1,1,1,1,1,2,2,2,2,2,2,2]);
  assert.doesNotMatch(JSON.stringify([preview,result,f.updates]),/示例值/);
});

test('change elsewhere in chain or late conflict stops without a second edit',async()=>{
  for(const role of [0,1,2]){
    const f=fixture(3,{after:({cells})=>{cells[role][2]='人工修改';}});
    const result=await f.go();
    assert.equal(result.isError,true);
    assert.equal(result.details.fieldIndex,3);
    assert.deepEqual(f.writes,[[1,0]]);
    assert.doesNotMatch(JSON.stringify(result),/人工修改|示例值/);
  }
});

test('lost receipt: only the original driver/session/fields can review and continue without repeating the first edit',async()=>{
  const f=fixture(2,{after:({writes})=>{if(writes.length===1)throw Error('lost receipt');}});
  const first=await f.go();
  const {resume_id}=first.details;
  assert.ok(resume_id&&first.isError);
  assert.equal(first.details.mayHaveExecuted,true);
  const reads=f.reads.length;
  const review={resume_id,preview_only:true};
  for(const denied of [()=>f.go(),()=>f.go({resume_id}),()=>f.go(review,'b'),()=>f.go({...review,via:{...point(1),pid:82}}),
    ()=>f.go({...review,mapping:[...f.mapping].reverse()}),()=>fixture().go(review)]){
    const blocked=await denied();
    assert.equal(blocked.isError,true);
  }
  assert.equal(f.reads.length,reads);
  assert.deepEqual(f.writes,[[1,0]]);
  const checked=await f.go(review);
  assert.equal(checked.details.reviewed,true);
  assert.equal(checked.details.remaining,3);
  const done=await f.go({resume_id});
  assert.ok(done.details.resumed,done.details.error);
  assert.equal(done.details.filled,3);
  assert.equal(done.details.verified,4);
  assert.deepEqual(f.writes,[[1,0],[1,1],[2,0],[2,1]]);
  assert.doesNotMatch(JSON.stringify([first,checked,done]),/示例值|Fixture|中转0/);
  assert.equal((await f.go(review)).isError,true);
  assert.equal((await f.go()).details.filled,0);
});

test('unknown empty, modified source or edited previously dispatched field cannot be replayed',async()=>{
  for(const change of ['clear','source','other','preview']){
    const f=fixture(2,{after:({writes})=>{if(writes.length===1)throw Error('lost');}});
    const {resume_id}=(await f.go()).details;
    if(change==='clear')f.cells[1][0]='';
    if(change==='source')f.cells[0][1]='变化';
    if(change==='other')f.cells[1][0]='人工草稿';
    const review={resume_id,preview_only:true};
    if(change==='preview'){
      f.cells[2][0]=f.cells[0][0];
      assert.ok((await f.go(review)).details.reviewed);
      f.cells[2][0]='';
    }else assert.equal((await f.go(review)).isError,true);
    assert.equal((await f.go({resume_id})).isError,true);
    assert.deepEqual(f.writes,[[1,0]]);
  }
});

test('a second interruption rotates the ticket, with the full prior set still protected',async()=>{
  const f=fixture(2,{after:({writes})=>{if(writes.length<=2)throw Error('lost');}});
  const first=(await f.go()).details.resume_id;
  assert.ok((await f.go({resume_id:first,preview_only:true})).details.reviewed);
  const second=(await f.go({resume_id:first})).details.resume_id;
  assert.ok(second&&second!==first);
  assert.equal((await f.go({resume_id:first,preview_only:true})).isError,true);
  f.cells[1][0]='';
  assert.equal((await f.go({resume_id:second,preview_only:true})).isError,true);
  assert.deepEqual(f.writes,[[1,0],[1,1]]);
});

test('expired, anonymous and aborted scenarios never resurrect a previous operation',async t=>{
  let now=Date.now();
  const timer=t.mock.method(Date,'now',()=>now);
  try{
    const f=fixture(2,{after:()=>{throw Error('unknown');}});
    const {resume_id,expiresAt}=(await f.go()).details;
    assert.equal(expiresAt-now,900000);
    const review={resume_id,preview_only:true};
    assert.equal((await f.go(review,'')).isError,true);
    now=expiresAt;
    const read=f.reads.length;
    assert.equal((await f.go(review)).isError,true);
    assert.equal((await f.go({resume_id})).isError,true);
    assert.equal(f.reads.length,read);
    assert.deepEqual(f.writes,[[1,0]]);
    const x=fixture(2,{after:()=>{throw Error('lost');}});
    assert.equal((await x.go({},'')).details.resume_id,undefined);
  }finally{timer.mock.restore();}
});

test('cancellation after a dispatched write permits only reviewed continuation, not background auto-retry',async()=>{
  const ctrl=new AbortController();
  const f=fixture(2,{after:()=>ctrl.abort()});
  const first=await f.go({},'s',ctrl.signal);
  assert.ok(first.isError&&first.details.resume_id);
  const {resume_id}=first.details;
  assert.deepEqual(f.writes,[[1,0]]);
  assert.ok((await f.go({resume_id,preview_only:true})).details.reviewed);
  const resumed=await f.go({resume_id});
  assert.equal(resumed.details.filled,3);
  assert.deepEqual(f.writes,[[1,0],[1,1],[2,0],[2,1]]);
});

test('batch preview and conflict receipts agree on all changed ordinals without exporting names or values',async()=>{
  const f=fixture(3);
  f.cells[1][0]='私有草稿';
  f.cells[1][1]=f.cells[0][1];
  f.cells[2][0]='用户草稿';
  f.cells[2][2]='另外的内容';
  for(const preview_only of [true,false]){
    const result=await f.go({preview_only});
    assert.equal(result.isError,true);
    const {diff}=result.details;
    assert.deepEqual([diff.same,diff.empty,diff.conflicts,diff.unconfirmed],[1,2,3,0]);
    assert.deepEqual(diff.rows.map(r=>[r.at,r.fieldIndex,r.state]),[
      ['via',1,'conflict'],['via',2,'same'],['via',3,'empty'],
      ['destination',1,'conflict'],['destination',2,'empty'],['destination',3,'conflict']]);
    assert.match(result.details.error,/中转第 1 组，目标第 1、3 组/);
    assert.doesNotMatch(JSON.stringify(result),/示例值|草稿|另外的内容|Fixture|来源0|目标1|中转2/);
    assert.deepEqual(f.writes,[]);
  }
  assert.equal(f.reads.length,6);
  const hint=controlPlan('微信到WPS再到QQ三个窗口接力，只看差异','win32').hint;
  assert.match(hint,/window_relay.*preview_only:true/);
});

test('cleared acknowledged fields are unconfirmed, not fillable; changed source discloses no old diff',async()=>{
  const f=fixture(2,{after:()=>{throw Error('lost');}});
  const {resume_id}=(await f.go()).details;
  f.cells[1][0]='';
  const result=await f.go({preview_only:true,resume_id});
  assert.equal(result.details.diff.unconfirmed,1);
  assert.equal(result.details.diff.rows[0].state,'unconfirmed');
  f.cells[0][1]='新内容';
  assert.equal((await f.go({preview_only:true,resume_id})).details.diff,undefined);
  assert.equal(f.writes.length,1);
});

test('incomplete relay snapshot: sibling conflicts stop immediately, prior matches cannot be silently refilled',async()=>{
  for(const mode of ['other','clear','unknown','changed','empty']){
    const f=fixture(2,{onRead:({cells,reads,role})=>{
      if(reads.length===4)cells[2][1]='';
      if(mode==='unknown')return reads.length===1?1:undefined;
      if(mode==='changed'&&reads.length===4)cells[0][1]='new source';
      if(role===1&&reads.length===3)return 0;
    }});
    if(mode==='other')f.cells[2][1]='private-input';
    if(mode==='clear'||mode==='unknown')f.cells[2][1]=f.cells[0][1];
    const result=await f.go();
    assert.equal(result.details.recovered,mode==='other'?0:1,mode);
    assert.equal(result.isError,mode!=='empty',mode);
    assert.equal(f.writes.length,mode==='empty'?4:0,mode);
    if(mode==='other'){
      assert.equal(result.details.diff,undefined);
      assert.equal(f.reads.length,3);
    }
    if(mode!=='empty'){
      assert.equal(result.details.at,mode==='changed'?'source':'destination');
      assert.equal(result.details.fieldIndex,2);
    }
    assert.doesNotMatch(JSON.stringify(result),/private-input|示例值|new source/);
  }
});
test('a missing sibling cannot mask a failed readback of the dispatched field',async()=>{
  const f=fixture(2,{after:({cells})=>{cells[1][0]='';},
    onRead:({writes,role})=>writes.length===1&&role===2?1:undefined});
  const r=await f.go();
  assert.ok(r.isError&&r.details.mayHaveExecuted);
  assert.deepEqual([r.details.at,r.details.fieldIndex,r.details.recovered],['via',1,0]);
  assert.deepEqual(f.writes,[[1,0]]);
});
