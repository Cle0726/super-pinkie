import './fixtures/enable-pc-duet.mjs';
// Real Windows UI Automation against three synthetic local programs only.
// Run with PINKIE_PARALLEL_TEST_ROOT pointing at a disposable SDK package.
import test from 'node:test';
import assert from 'node:assert/strict';
import {lab} from './fixtures/duet-offices.mjs';
const root=process.env.PINKIE_PARALLEL_TEST_ROOT;
const fields={wx:'消息草稿',wps:'通知 B2',qq:'消息草稿'};
const notice='周六九点在西湖集合',reply='两人参加，编号 007';
test('three synthetic clients, real UIA: two routes, no foreground, no sends and fail-closed controls',
  {skip:process.platform!=='win32'||!root,timeout:90000},async t=>{
    const {move,run,pin,state,event,stats}=await lab(t);
    const pass=async(task,filled=1)=>{
      const r=await task;
      assert.equal(r.isError,false,r.details.error);
      assert.equal(r.details.filled,filled);
      assert.equal(r.details.submitted,false);
    };
    const refuse=async task=>{
      const r=await task;
      assert.equal(r.isError,true);
      assert.equal(r.details.mayHaveExecuted,false);
    };
    await event('wx','notice');
    const probe=await run({action:'window_probe',arguments:{...pin.wps,names:['通知 B2','回复 C2','备注 D2']}});
    assert.equal(probe.details.contextVerified,true);
    assert.equal(probe.details.results[0].state,'listed');
    assert.notEqual(probe.details.results[2].state,'listed');
    await pass(move('wx','wps',{preview:true}),0);
    assert.equal(state('wps').first,'');
    await pass(move('wx','wps'));
    assert.equal(state('wps').first,notice);
    await pass(move('wx','wps'),0);
    await pass(move('wps','qq'));
    await pass(move('wps','qq'),0);
    assert.equal(state('qq').first,notice);
    assert.equal(state('qq').edits,1);
    await event('qq','reply');
    await pass(move('qq','wps',{to:'回复 C2'}));
    assert.equal(state('wps').second,reply);
    assert.equal(state('wps').edits,2);
    await event('wx','occupied');
    await refuse(move('wps','wx',{from:'回复 C2'}));
    assert.equal(state('wx').first,'自己写的草稿');
    await event('wx','clear');
    await event('wx','duplicate');
    await refuse(move('wps','wx',{from:'回复 C2'}));
    await event('wx','remove');
    await event('wx','disable');
    await refuse(move('wps','wx',{from:'回复 C2'}));
    await event('wx','enable');
    await refuse(move('qq','wps',{to:'备注 D2'}));
    assert.equal(stats().writes,3);
    await event('wx','hide');
    let rebuilt=false;
    const recovered=await move('wps','wx',{from:'回复 C2',after:async k=>{
      if(k==='wx'&&!rebuilt){rebuilt=true;await event('wx','rebuild');}
    }});
    assert.equal(recovered.details.recovered,1);
    assert.equal(recovered.details.filled,1,recovered.details.error);
    assert.equal(state('wx').first,reply);
    assert.equal(state('wx').edits,1);
    assert.equal(stats().writes,4);
    // Same PID, HWND and title. Preserve the old name in the sidebar,
    // so a naive "is this text anywhere in the tree?" check will fail.
    await event('qq','clear');
    await event('qq','switch');
    assert.equal(state('qq').header,'另一个对象');
    const other=await move('wps','qq');
    assert.equal(other.isError,true);
    assert.equal(other.details.mayHaveExecuted,false);
    assert.match(other.details.error,/会话或工作表/);
    assert.doesNotMatch(JSON.stringify(other),/另一个对象|活动小组/);
    await event('qq','restore');
    await event('wps','switch');
    await refuse(move('wps','qq'));
    const wrong=await run({action:'window_probe',arguments:{...pin.wps,names:['通知 B2']}});
    assert.equal(wrong.isError,true);
    await event('wps','sheet');
    // Simulate a switch while the source is being inspected.
    await refuse(move('wps','qq',{after:async k=>{if(k==='wps')await event('qq','switch');}}));
    const form={action:'window_form',arguments:{...pin.qq,fields:[{name:fields.qq,value:'仅草稿'}]}};
    assert.equal((await run(form)).isError,true);
    assert.equal(state('qq').first,'');
    assert.equal(stats().writes,4);
    await event('qq','restore');
    // A heading change during readback must stop with an uncertain
    // receipt. The first write may have landed, never retry it.
    let round=0;
    const uncertain=await move('wps','qq',{after:async k=>{
      if(k==='wps'&&++round===2)await event('qq','switch');
    }});
    assert.equal(uncertain.isError,true);
    assert.equal(uncertain.details.mayHaveExecuted,true);
    assert.match(uncertain.details.error,/可能已有部分写入/);
    assert.equal(stats().writes,5);
    assert.equal(state('qq').edits,2);
    t.diagnostic('scope checks: destination, source, during read, form and post-write; no retry');
    t.diagnostic('wx -> wps -> qq, qq -> wps -> wx; '+stats().reads+' pinned reads, 4 confirmed writes + 1 interrupted readback, 0 activations, 0 sends');
  });

test('one window_relay call preflights the entire chain and recovers a rebuilt composer without typing twice',
  {skip:process.platform!=='win32'||!root,timeout:90000},async t=>{
    const {run,pin,state,event,stats}=await lab(t);
    const point=k=>({...pin[k],field:fields[k]});
    const params={action:'window_relay',arguments:{...point('qq'),source:point('wx'),via:point('wps')}};
    await event('wx','notice');
    await event('qq','occupied');
    const conflict=await run(params,[]);
    assert.equal(conflict.details.mayHaveExecuted,false);
    assert.equal(conflict.details.at,'destination');
    assert.equal(state('wps').first,'');
    await event('qq','clear');
    const preview=await run({...params,arguments:{...params.arguments,preview_only:true}},[]);
    assert.equal(preview.details.remaining,2);
    assert.equal(stats().writes,0);
    await event('qq','hide');
    let rebuilt=false;
    const done=await run(params,['wps','qq'],async k=>{
      if(!rebuilt&&k==='qq'){rebuilt=true;await event('qq','rebuild');}
    });
    assert.equal(done.isError,false,done.details.error);
    assert.deepEqual([done.details.verified,done.details.filled,done.details.recovered],[2,2,1]);
    assert.equal((await run(params,[])).details.filled,0);
    for(const k of ['wps','qq']){
      assert.equal(state(k).first,notice);
      assert.equal(state(k).edits,1);
    }
    assert.equal(stats().writes,2);
    t.diagnostic('one relay: preview, terminal conflict, rebuilt composer, both fields verified, replay 0 edits');
  });

test('two activity fields: final conflict blocks the entire relay, then four real background edits with zero replay',
  {skip:process.platform!=='win32'||!root,timeout:90000},async t=>{
    const {run,pin,state,event,stats}=await lab(t);
    for(const k of ['wx','wps','qq'])await event(k,'activity');
    const mapping=[{from:'活动名称',via:'活动 D3',to:'通知标题'},{from:'集合地点',via:'地点 E3',to:'通知地点'}];
    const params={action:'window_relay',arguments:{...pin.qq,source:pin.wx,via:pin.wps,mapping}};
    await event('qq','conflict');
    await event('wps','conflict');
    const both=await run({...params,arguments:{...params.arguments,preview_only:true}},[]);
    assert.equal(both.isError,true);
    assert.equal(both.details.diff.conflicts,2);
    assert.deepEqual(both.details.diff.rows.filter(r=>r.state==='conflict').map(r=>[r.at,r.fieldIndex]),
      [['via',2],['destination',2]]);
    assert.doesNotMatch(JSON.stringify(both),/用户修改|周末阅读|西湖书屋/);
    assert.equal(stats().writes,0);
    await event('wps','vacate');
    const blocked=await run(params,[]);
    assert.equal(blocked.isError,true);
    assert.equal(blocked.details.at,'destination');
    assert.equal(blocked.details.fieldIndex,2);
    assert.equal(stats().writes,0);
    assert.equal(state('qq').place,'用户修改');
    await event('qq','vacate');
    const preview=await run({...params,arguments:{...params.arguments,preview_only:true}},[]);
    assert.equal(preview.details.remaining,4);
    assert.equal(preview.details.diff.empty,4);
    const done=await run(params,['wps','qq']);
    assert.equal(done.isError,false,done.details.error);
    assert.deepEqual([done.details.fields,done.details.filled,done.details.verified],[2,4,4]);
    assert.doesNotMatch(JSON.stringify(done),/周末阅读|西湖书屋/);
    assert.equal((await run(params,[])).details.filled,0);
    for(const k of ['wps','qq']){
      assert.equal(state(k).topic,'周末阅读');
      assert.equal(state(k).place,'西湖书屋 007');
      assert.equal(state(k).edits,2);
    }
    assert.equal(stats().writes,4);
    t.diagnostic('real UIA: final conflict zero edits, then 2 fields x 2 verified, replay zero, sends zero');
  });

test('real UIA lost acknowledgement: inspect all three windows before finishing only the two missing edits',
  {skip:process.platform!=='win32'||!root,timeout:90000},async t=>{
    const {run,pin,state,event,stats}=await lab(t,{loseReceiptAt:2});
    for(const k of ['wx','wps','qq'])await event(k,'activity');
    const mapping=[{from:'活动名称',via:'活动 D3',to:'通知标题'},{from:'集合地点',via:'地点 E3',to:'通知地点'}];
    const request=extra=>({action:'window_relay',arguments:{...pin.qq,source:pin.wx,via:pin.wps,mapping,...extra}});
    const fail=await run(request({}),['wps']);
    const {resume_id}=fail.details;
    assert.ok(fail.isError&&resume_id&&fail.details.mayHaveExecuted);
    assert.equal(state('wps').edits,2);
    assert.equal(state('qq').edits,0);
    assert.equal((await run(request({resume_id}),[])).isError,true);
    await event('qq','switch');
    const review=request({resume_id,preview_only:true});
    assert.equal((await run(review,[])).isError,true);
    await event('qq','restore');
    const ok=await run(review,[]);
    assert.equal(ok.details.reviewed,true,ok.details.error);
    assert.equal(ok.details.remaining,2);
    assert.equal(stats().writes,2);
    const done=await run(request({resume_id}),['qq']);
    assert.equal(done.details.resumed,true,done.details.error);
    assert.equal(done.details.filled,2);
    assert.equal(done.details.verified,4);
    assert.equal(stats().writes,4);
    for(const k of ['wps','qq']){
      assert.equal(state(k).topic,state('wx').topic);
      assert.equal(state(k).place,state('wx').place);
      assert.equal(state(k).edits,2);
    }
    assert.equal((await run(review,[])).isError,true);
    t.diagnostic('lost receipt after actual WPS edit: wrong chat blocked, reviewed 2/4, resumed 2, exact counts 2+2');
  });

test('window_form real UIA: both fields read back, same-value repeat and occupied field do not write',
  {skip:process.platform!=='win32'||!root,timeout:90000},async t=>{
    const {run,pin,state,event,stats}=await lab(t);
    await event('wps','activity');
    const fields=[{name:'活动 D3',value:'读书会'},{name:'地点 E3',value:'活动室'}];
    const fill=()=>run({action:'window_form',arguments:{...pin.wps,fields}},'wps');
    const first=await fill();
    assert.equal(first.isError,false,first.details.error);
    assert.deepEqual([first.details.filled,first.details.verified],[2,2]);
    assert.deepEqual([state('wps').topic,state('wps').place],['读书会','活动室']);
    assert.equal((await fill()).details.filled,0);
    await event('wps','conflict');
    assert.equal((await fill()).isError,true);
    assert.equal(state('wps').place,'用户修改');
    assert.equal(stats().writes,2);
    t.diagnostic('real form: 2 edits, replay 0, conflict 0, no screenshots, activation or submit');
  });
