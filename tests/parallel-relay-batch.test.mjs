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
      const id='test'+ ++serial;
      const tree=mapping.map((m,i)=>'- ['+i+'] Edit "'+m[columns[role]]+'" ['+
        (cells[role][i]?'value="'+cells[role][i]+'" ':'')+'actions=[set_value]]').join('\n');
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
