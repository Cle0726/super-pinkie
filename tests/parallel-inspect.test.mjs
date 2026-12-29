import './fixtures/enable-pc-duet.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {createCuaComputerTool} from '../services/mode-architecture/computer-tool.mjs';

const target={pid:12,window_id:300,window_title:'Draft'};
const watch={...target,expect_labels:['导出完成'],stop_labels:['导出失败']};
const controls=[
  '- [1] Button "预览" [actions=[invoke]]',
  '- [2] Edit "备注" [id=private value="secret" actions=[set_value]]',
  '- [3] Button "确定" [actions=[invoke]]',
  '- [4] Button "确定" [actions=[invoke]]',
  '- [5] Button "锁定" [enabled=false actions=[invoke]]',
  '- [6] Edit "授权" [password=true value="secret" actions=[set_value]]',
  '- [7] ComboBox "分类" [actions=[unexpected]]'
].join('\n');

function fixture(next){
  const jobs=[],activity=[],updates=[];
  const controller=new AbortController();
  const driver={epoch:0,interruption:controller.signal,activity:s=>activity.push(s),async run(job){
    jobs.push(job);
    assert.ok(['list_windows','get_window_state'].includes(job.tool));
    if(job.tool==='get_window_state')
      assert.deepEqual(job.args,{pid:target.pid,window_id:target.window_id,include_screenshot:false});
    const data={...target,snapshot_id:'private-id',tree_markdown:controls};
    return next?.(jobs.length,data)||{data};
  }};
  const tool=createCuaComputerTool({},undefined,{},driver);
  const run=(action,args,signal)=>tool.execute('test',{action,arguments:args},signal,u=>updates.push(u.details.stage));
  return {jobs,activity,updates,driver,run,pause:()=>{driver.epoch++;controller.abort();}};
}

test('find: one list, only filtered candidates and no silent selection even when the list is incomplete',async()=>{
  const w=(title,window_id=1)=>({title,pid:2,window_id,other:'PRIVATE'});
  const windows=[w('Project A'),w('Project B',3),w('Other')];
  const {jobs,run}=fixture(()=>({data:{windows}}));
  const find=async title_contains=>(await run('window_find',{title_contains})).details;
  const results=await find('proJECT');
  assert.equal(results.state,'ambiguous');
  assert.equal(results.candidates.length,2);
  assert.doesNotMatch(JSON.stringify(results),/Other|PRIVATE/);
  assert.equal((await find('A.*')).state,'missing');
  assert.equal((await find('Project A')).state,'candidate');
  windows.push(w('Project A',0),w('Project A password'));
  const incomplete=await find('Project A');
  assert.equal(incomplete.state,'partial');
  assert.equal(incomplete.candidates.length,1);
  for(let n=0;n<10;n++)windows.push(w('Project C',n+10));
  assert.equal((await find('Project C')).candidates.length,6);
  assert.ok(jobs.length===5&&jobs.every(j=>j.tool==='list_windows'&&!Object.keys(j.args).length));
});

test('probe: one metadata-only read for up to 8 names, no values, coordinates or reusable tokens',async()=>{
  const {run,jobs}=fixture();
  const result=await run('window_probe',{...target,names:['备注','预览','确定','锁定','授权','分类','缺项']});
  assert.equal(result.isError,false);
  assert.deepEqual(result.details.results.map(r=>r.state),['listed','listed','ambiguous','blocked','blocked','unconfirmed','not_seen']);
  assert.deepEqual(result.details.results[0].advertised,['set_value']);
  assert.doesNotMatch(JSON.stringify(result),/secret|private|unexpected|bounds|token/);
  assert.equal(jobs.length,1);
  const profile=await run('control_profile',{});
  for(const action of ['window_find','window_wait','window_probe'])assert.ok(profile.details.templates.includes(action));
  assert.equal(jobs.length,1);
});

test('read-only plans reject fallback, desktop targets, partial targets, unexpected fields and invalid limits before any SDK call',async()=>{
  const {run,jobs}=fixture();
  for(const args of [{title_contains:' '},{title_contains:'A'},{title_contains:'密码'},{title_contains:'Draft',steps:[]}]){
    assert.equal((await run('window_find',args)).isError,true);
  }
  for(const args of [{names:['预览'],target:'desktop'},{names:['预览'],pid:0},{names:['密码']},
    {names:['a','a']},{names:['a'],include_screenshot:true},{names:['a'],foreground_fallback:true}]){
    assert.equal((await run('window_probe',{...target,...args})).isError,true);
  }
  for(const args of [{wait_ms:1},{wait_ms:20001},{wait_ms:NaN},{stop_labels:['导出完成']},
    {expect_labels:[]},{expect_labels:['验证码']},{expect_labels:['完成\n']},{window_title:''},{session:'bad'}]){
    assert.equal((await run('window_wait',{...watch,...args})).isError,true);
  }
  assert.equal(jobs.length,0);
});

test('reads fail closed for swapped or truncated windows and refused UIA access',async()=>{
  for(const override of [{pid:13},{window_id:34},{window_title:'Draft 2'},{truncated:true},{snapshot_id:''},{tree_markdown:null},null]){
    const {run,jobs}=fixture((i,d)=>override?{data:{...d,...override}}:{isError:true,text:'denied'});
    assert.equal((await run('window_wait',watch)).isError,true);
    assert.equal((await run('window_probe',{...target,names:['预览']})).isError,true);
    assert.equal(jobs.length,2);
  }
});

test('wait distinguishes an existing message, exact failure labels and conflicting labels; no action follows',async()=>{
  const done='- [2] Text "导出完成"';
  const fail='- StatusBar "导出失败" [id=status]';
  for(const [tree,expected] of [[done,'already_present'],[fail,'stop_label'],[done+'\n'+fail,'ambiguous'],[done+'\n'+done,'ambiguous']]){
    const {run,jobs,updates}=fixture((n,d)=>({data:{...d,tree_markdown:tree}}));
    const result=await run('window_wait',watch);
    assert.equal(result.details.state,expected);
    assert.equal(jobs.length,1);
    assert.deepEqual(updates,['waiting']);
  }
});

test('wait cannot match button, value, hidden items, partial or negated status; returns bounded timeout',async()=>{
  const tree=['- Text "未导出完成"','- Edit "备注" [value="导出完成"]','- Button "导出完成"',
    '- Text "导出完成" [protected]','- Text "导出完成" [hidden=true]','- StatusBar "导出完成后"'].join('\n');
  const {run,jobs,activity}=fixture((n,d)=>({data:{...d,tree_markdown:tree}}));
  const result=await run('window_wait',{...watch,wait_ms:500});
  assert.equal(result.details.state,'timeout');
  assert.deepEqual(result.details.labels,[]);
  assert.equal(jobs.length,1);
  assert.ok(activity.includes('waiting'));
});

test('a label appears on a later read, but replacement of the pinned window cannot confirm anything',async()=>{
  await Promise.all([false,true].map(async changed=>{
    const {run,jobs}=fixture((i,d)=>i===1?{data:d}:{data:{...d,window_id:changed?5:300,tree_markdown:'- Text "导出完成"'}});
    const result=await run('window_wait',watch);
    assert.equal(result.isError,changed);
    if(!changed)assert.equal(result.details.state,'appeared');
    assert.equal(jobs.length,2);
  }));
});

test('pause and agent abort break a pending wait immediately; no stale read; release the worker lease', {timeout:2500}, async()=>{
  for(const why of ['pause','abort']){
    const user=new AbortController();
    const {run,pause,jobs,driver}=fixture();
    const entered=new Promise(resolve=>{driver.activity=stage=>{if(stage==='waiting')resolve();};});
    const active=run('window_wait',{...watch,wait_ms:20000},user.signal);
    await entered;
    const busy=await run('window_probe',{...target,names:['预览']});
    assert.match(busy.details.error,/另一组/);
    if(why==='pause')pause();else user.abort();
    const result=await active;
    assert.match(result.details.error,/中断/);
    assert.equal(jobs.length,1);
    driver.interruption=new AbortController().signal;
    assert.equal((await run('window_probe',{...target,names:['预览']})).isError,false);
  }
});

test('a late final read is a timed-out wait, never proof of a new status or permission to retry',async()=>{
  const {run,jobs}=fixture(async(n,d)=>{
    await new Promise(resolve=>setTimeout(resolve,550));
    return {data:{...d,tree_markdown:'- Text "导出完成"'}};
  });
  const result=await run('window_wait',{...watch,wait_ms:500});
  assert.equal(result.details.state,'timeout');
  assert.deepEqual(result.details.labels,[]);
  assert.equal(result.details.reads,1);
  assert.equal(jobs.length,1);
});

test('do not launch a final UIA poll with a near-zero remaining budget',async()=>{
  const {run,jobs}=fixture((n,data)=>({data}));
  const result=await run('window_wait',{...watch,wait_ms:840});
  assert.equal(result.details.state,'timeout');
  assert.equal(jobs.length,1);
});
