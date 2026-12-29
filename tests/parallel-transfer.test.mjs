import './fixtures/enable-pc-duet.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {createCuaComputerTool} from '../services/mode-architecture/computer-tool.mjs';
const src={pid:15,window_id:150,window_title:'Catalog'};
const dst={pid:17,window_id:170,window_title:'Notes'};
const mapping=[{from:'Project',to:'Subject'},{from:'Site',to:'Venue'}];
const args={...dst,source:src,mapping};
function fixture(change){
  let seq=0;
  const source=['Sample One','Sample Two'],dest=['',''],writes=[],jobs=[];
  const controller=new AbortController();
  const driver={interruption:controller.signal,async run(job){
    jobs.push(job);
    const {tool,args:a}=job;
    if(tool==='run_steps'){
      assert.equal(a.pid,dst.pid);assert.equal(a.window_id,dst.window_id);
      assert.equal(a.delivery_mode,'background');assert.equal(a.foreground_fallback,false);
      assert.equal(a.steps.length,1);assert.equal(a.steps[0].tool,'set_value');
      const {element_token,value}=a.steps[0].args;
      const index=Number(element_token.split(':')[1])-seq*10;
      assert.ok(index===0||index===1);
      assert.equal(dest[index],'');assert.equal(value,source[index]);
      writes.push(index);dest[index]=value;
      return change?.({source,dest,writes,controller}) || {data:{steps:[{ok:true}]}};
    }
    assert.equal(tool,'get_window_state');assert.equal(a.include_screenshot,false);
    const reading=a.pid===src.pid;
    const data={...(reading?src:dst),snapshot_id:'x'+(++seq)};
    data.tree_markdown=mapping.map((m,i)=>{
      const val=(reading?source:dest)[i];
      return '- ['+(seq*10+i)+'] Edit "'+(reading?m.from:m.to)+'" ['+(val?'value="'+val+'" ':'')+'actions=[set_value]]';
    }).join('\n');
    return change?.({data,reading,source,dest,writes,controller})||{data};
  }};
  const tool=createCuaComputerTool({},undefined,{},driver);
  const run=(input={},top={})=>tool.execute('id',{action:'window_transfer',arguments:{...args,...input},...top});
  return {jobs,source,dest,writes,run};
}
test('transfer checks every pair before writing, supports preview and uses fresh tokens, no values in receipts',async()=>{
  const f=fixture();
  const preview=await f.run({preview_only:true});
  assert.equal(preview.details.remaining,2);assert.equal(f.writes.length,0);
  const done=await f.run();
  assert.deepEqual(f.writes,[0,1]);assert.equal(done.details.filled,2);
  assert.deepEqual(f.dest,f.source);
  assert.equal((await f.run()).details.filled,0);
  assert.deepEqual(f.writes,[0,1]);
  assert.doesNotMatch(JSON.stringify([preview,done]),/Sample/);
});
test('transfer: reject extra commands, unsafe targets and duplicate or sensitive mappings before access',async()=>{
  const f=fixture();
  for(const input of [{source:dst},{source:{...src,session:'bad'}},{source:{...src,pid:0}},{foreground_fallback:true},
    {mapping:[mapping[0],mapping[0]]},{mapping:[{from:'Password',to:'Venue'}]},
    {mapping:[{from:'Project',to:'Venue',text:'other'}]},{steps:[]},{mapping:[]},{preview_only:'true'}])
    assert.equal((await f.run(input)).isError,true);
  assert.equal((await f.run({},{outputFile:'not-allowed'})).isError,true);
  assert.equal(f.jobs.length,0);
});
test('transfer: preflight stops on conflict, truncation, conflicting identity, protected or ambiguous controls',async()=>{
  for(const why of ['duplicate','protected','conflict','truncated','swapped','disabled','formula','escaped','masked','empty']){
    const f=fixture(({data,reading})=>{
      if(!data)return;
      if(why==='duplicate')data.tree_markdown+='\n'+data.tree_markdown;
      if(why==='protected')data.tree_markdown=data.tree_markdown.replace('actions','password=true actions');
      if(why==='disabled')data.tree_markdown=data.tree_markdown.replace('actions','disabled actions');
      if(why==='swapped'&&!reading)data.pid++;
      if(why==='truncated')data.truncated=true;
    });
    if(why==='conflict')f.dest[1]='User data';
    if(why==='formula')f.source[1]='=1+2';
    if(why==='escaped')f.source[1]='a"b';
    if(why==='masked')f.source[0]='******';
    if(why==='empty')f.source[1]='';
    assert.equal((await f.run()).isError,true,why);
    assert.deepEqual(f.writes,[]);
  }
});
test('transfer: one bounded read-only rebind after rerender; matching autofill requires no second write',async()=>{
  let missing=true;
  const f=fixture(({data,reading,writes,dest,source})=>{
    if(!data)dest[1]=source[1];
    else if(!reading&&writes.length===1&&missing){data.tree_markdown=data.tree_markdown.split('\n')[0];missing=false;}
  });
  const r=await f.run();
  assert.equal(r.isError,false);
  assert.equal(r.details.recovered,1);assert.equal(r.details.verified,2);
  assert.deepEqual(f.writes,[0]);assert.deepEqual(f.dest,f.source);
});
test('transfer: no replays or later actions during pause, lost result, unstable controls, source or destination changes',async()=>{
  for(const why of ['pause','no-receipt','lost','target','source','missing','not-applied']){
    const f=fixture(({data,reading,writes,dest,source,controller})=>{
      if(data){
        if(writes.length===1&&why==='missing'&&!reading)data.tree_markdown='';
        return;
      }
      if(why==='pause')controller.abort();
      if(why==='lost')throw Error('Sample One');
      if(why==='no-receipt')return {data:{}};
      if(why==='target')dest[1]='User data';
      if(why==='source')source[1]='Other';
      if(why==='not-applied')dest[0]='';
    });
    const r=await f.run();
    assert.equal(r.isError,true,why);assert.equal(r.details.mayHaveExecuted,true);
    assert.deepEqual(f.writes,[0]);assert.doesNotMatch(JSON.stringify(r),/Sample|User data/);
    if(why==='pause')assert.equal(f.jobs.length,3);
  }
});

test('mutable chat/sheet titles require explicit scope on both sides and in the form template',async()=>{
  const f=fixture();
  for(const name of ['微信','QQ','WeChat','会议.xlsx - WPS 表格']){
    assert.equal((await f.run({window_title:name})).isError,true);
    assert.equal((await f.run({source:{...src,window_title:name}})).isError,true);
  }
  for(const label of ['',' 会议','密钥','当前会话…','甲\n乙','A"','群名...',null,42])
    assert.equal((await f.run({context_label:label})).isError,true);
  assert.equal((await f.run({}, {action:'window_form',arguments:{
    ...dst,window_title:'QQ',fields:[{name:'草稿',value:'例子'}]}})).isError,true);
  assert.deepEqual(f.jobs,[]);
});

test('scope must match the dedicated active header, not sidebar, input, hidden, duplicate or changed text',async()=>{
  const expected='活动小组',head='- Text "活动小组" [id=ConversationHeader]';
  for(const text of ['',head+'\n'+head,head+'\n- Text "其他" [id=ConversationHeader]',
    head.replace('活动小组','活动小组二'),head.replace('Text','Button'),
    head.replace('Header]','Header hidden=true]'),head.replace('Header]','Header offscreen=true]'),
    head.replace('ConversationHeader','ActiveSheet'),head.replace('活动小组','另一个群')]){
    const f=fixture(({data,reading})=>{
      if(data&&!reading){
        data.window_title='QQ';
        data.tree_markdown+='\n- Text "活动小组" [id=Sidebar]\n'+text;
      }
    });
    const result=await f.run({window_title:'QQ',context_label:expected});
    assert.equal(result.isError,true);
    assert.equal(result.details.mayHaveExecuted,false);
    assert.doesNotMatch(JSON.stringify(result),/活动小组|另一个群/);
    assert.deepEqual(f.writes,[]);
  }
});

test('after one confirmed SDK step another active sheet prevents the second write and is not retried',async()=>{
  const f=fixture(({data,reading,writes})=>{
    if(!data||reading)return;
    data.window_title='WPS';
    data.tree_markdown+='\n- Text "'+(writes.length?'其他':'活动通知表')+'" [id=ActiveSheet]';
  });
  const result=await f.run({window_title:'WPS',context_label:'活动通知表'});
  assert.equal(result.details.mayHaveExecuted,true);
  assert.equal(result.isError,true);
  assert.equal(result.details.submitted,false);
  assert.deepEqual(f.writes,[0]);
  assert.equal(f.dest[1],'');
});

test('read-only diff for two windows lists all positions, not their contents or reusable tokens',async()=>{
  const f=fixture();
  f.dest[0]=f.source[0];
  const good=await f.run({preview_only:true});
  assert.deepEqual(good.details.diff,{same:1,empty:1,conflicts:0,unconfirmed:0,rows:[
    {at:'destination',fieldIndex:1,state:'same'},{at:'destination',fieldIndex:2,state:'empty'}]});
  f.dest[0]='First private draft';
  f.dest[1]='Second private draft';
  const bad=await f.run({preview_only:true});
  assert.equal(bad.isError,true);
  assert.equal(bad.details.diff.conflicts,2);
  assert.deepEqual(bad.details.diff.rows.map(r=>r.fieldIndex),[1,2]);
  assert.match(bad.details.error,/目标第 1、2 组/);
  assert.doesNotMatch(JSON.stringify([good,bad]),/Sample|private draft|Subject|Venue|Project|snapshot_id/);
  assert.equal(f.writes.length,0);
});

test('a missing field must not discard observed conflicts, occupied slots or a partial source baseline',async()=>{
  for(const mode of ['other','clear','changed','missing']){
    const f=fixture(({data,reading,source,dest})=>{
      if(!data)return;
      if((mode==='changed')===reading&&(data.snapshot_id==='x1'||data.snapshot_id==='x2'||mode==='missing')){
        data.tree_markdown=data.tree_markdown.split('\n')[1];
        if(mode==='changed')source[1]='changed';
        if(!reading)dest[1]='';
      }
    });
    if(mode==='other')f.dest[1]='private-input';
    if(mode==='clear')f.dest[1]=f.source[1];
    const result=await f.run();
    assert.equal(result.isError,true,mode);
    assert.equal(result.details.at,mode==='changed'?'source':'destination');
    assert.equal(result.details.fieldIndex,mode==='missing'?1:2);
    assert.equal(result.details.recovered,mode==='other'?0:1);
    assert.equal(f.writes.length,0);
    assert.doesNotMatch(JSON.stringify(result),/private-input|Sample/);
  }
});
