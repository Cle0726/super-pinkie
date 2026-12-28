import './fixtures/enable-pc-duet.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {createCuaComputerTool} from '../services/mode-architecture/computer-tool.mjs';
import {controlPlan} from '../services/mode-architecture/parallel-control.mjs';

const a={pid:7,window_id:4,window_title:'Draft',names:['City','Area']};
const b={...a,window_id:5,window_title:'Data'};
function lab(change){
  const jobs=[];
  const tool=createCuaComputerTool({},undefined,{}, {async run(job){
    jobs.push(job);
    const w=job.args.window_id===4?a:b;
    const data={...w,snapshot_id:'private',tree_markdown:[
      '- [1] Edit "City" [value="North" actions=[set_value]]',
      '- [2] Edit "Area" [value="'+(w===a?'West':'East')+'" actions=[set_value]]',
      '- [3] Text "Ready"','- Text "Ready"','- Text "Stopped" [hidden=true]',
      '- [4] Button "Done" [actions=[invoke]]'
    ].join('\n')};
    change?.(data,jobs.length);
    return {data};
  }});
  return {jobs,run:(action,windows,extras={},signal)=>tool.execute('check',{action,arguments:{windows,...extras}},signal)};
}

test('read-only lists compare positions locally, report no values, distinguish duplicate and hidden labels',async()=>{
  const {jobs,run}=lab();
  const reply=await run('window_match',[a,b]);
  assert.deepEqual(reply.details.results[1].states,['same','different']);
  assert.doesNotMatch(JSON.stringify(reply),/private|North|West|East|Draft/);
  const list=await run('window_checklist',[{...a,names:['Ready','Done'],stop_labels:['Stopped']}]);
  assert.deepEqual(list.details.results[0],{window:1,states:['ambiguous','not_seen'],stops:['not_seen']});
  assert.equal(jobs.length,3);
  for(const job of jobs){
    assert.equal(job.tool,'get_window_state');
    assert.equal(job.args.include_screenshot,false);
  }
});

test('missing, masked, ambiguous, disabled and unknown reference values never count as filled or equal',async()=>{
  for(const patch of ['password=true ','enabled=false ','id=secret ','value="***" ']){
    const {run}=lab(data=>{data.tree_markdown=data.tree_markdown.replace('value="North" ',patch);});
    const res=await run('window_match',[a,b]);
    assert.equal(res.details.results[1].states[0],'unconfirmed');
  }
  const {run}=lab(data=>{data.tree_markdown+='\n- [5] Edit "City" [actions=[set_value]]';});
  const res=await run('window_blanks',[{...a,names:['City','Missing']}]);
  assert.deepEqual(res.details.results[0].states,['unconfirmed','not_seen']);
});

test('all targets validated before reads; swapped, truncated and interrupted reads return no verdict',async()=>{
  const {run,jobs}=lab();
  for(const windows of [[a],[a,a],[a,{...b,names:['City']}],[a,{...b,names:['token','Area']}],
    [a,{...b,window_title:'WPS'}],[a,{...b,foreground_fallback:true}],[a,{...b,click:true}]]){
    assert.ok((await run('window_match',windows)).isError);
  }
  assert.ok((await run('window_checklist',[{...a,stop_labels:a.names}])).isError);
  assert.ok((await run('window_blanks',[a],{steps:[]})).isError);
  assert.equal(jobs.length,0);
  for(const change of [{truncated:true},{window_id:99},{window_title:'changed'}]){
    const x=lab(data=>Object.assign(data,change));
    assert.ok((await x.run('window_match',[a,b])).isError);
    assert.equal(x.jobs.length,1);
  }
  const abort=new AbortController();
  const x=lab(()=>abort.abort());
  assert.ok((await x.run('window_match',[a,b],{},abort.signal)).isError);
  assert.equal(x.jobs.length,1);
});

test('window checks only route explicit local reviews',()=>{
  for(const [intent,action] of [['检查这几个窗口有没有漏填','window_blanks'],
    ['核对两个窗口的字段是否一致','window_match'],['检查各窗口的完成和异常提示','window_checklist']]){
    assert.ok(controlPlan(intent,'win32').hint.includes(action));
    assert.ok(!controlPlan('在网页上'+intent,'win32')?.hint.includes(action));
  }
});

test('跨窗查重能找到不含首窗的重复组，数量缺失不算零，也不泄露原值',async()=>{
  const rows=[4,5,6].map(window_id=>({...a,window_id,names:['Quantity']}));
  const make=values=>lab((data,i)=>{
    data.window_id=rows[i-1].window_id;
    data.window_title='Draft';
    data.tree_markdown='- [1] Edit "Quantity" [value="'+values[i-1]+'" actions=[set_value]]';
  });
  const d=await make(['007','7','7']).run('window_duplicates',rows);
  assert.deepEqual(d.details.duplicates,[[2,3]]);
  assert.doesNotMatch(JSON.stringify(d),/007|Quantity|private/);
  const sum=await make(['0','12','15']).run('window_total',rows);
  assert.equal(sum.details.total,27);
  for(const s of ['','01','1,200','-1','1.5','10箱','1234567890','***']){
    const out=await make(['7','12',s]).run('window_total',rows);
    assert.equal(out.details.verification,'unconfirmed');
    assert.ok(!Object.hasOwn(out.details,'total'));
  }
  const missing=await make(['7','7','']).run('window_duplicates',rows);
  assert.equal(missing.details.verification,'unconfirmed');
  assert.equal(missing.details.duplicates,undefined);
  const {jobs,run}=lab();
  for(const windows of [[rows[0]],rows.slice(0,2).map(r=>({...r,names:['Phone']})),
    [rows[0],{...rows[1],names:['Count']}],[rows[0],{...rows[1],names:['Quantity','Count']}]]){
    assert.ok((await run('window_total',windows)).isError);
  }
  assert.equal(jobs.length,0);
  for(const [text,action] of [['给这三个窗口的编号查重','window_duplicates'],['合计三个窗口的数量','window_total']]){
    assert.match(controlPlan(text,'win32').hint,new RegExp(action));
    for(const prefix of ['不要','打开网页','不要操作电脑，'])assert.ok(!controlPlan(prefix+text,'win32')?.hint.includes(action));
  }
});
