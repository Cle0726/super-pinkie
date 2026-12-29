import './fixtures/enable-pc-duet.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {createLiveScreen} from '../services/mode-architecture/live-screen.mjs';
import {AppBrowserServers,createAppBrowserTool,interruptBrowserTasks} from '../services/mode-architecture/app-browser.mjs';

const url='https://example.test/notes',tabId='own';
const fields=[{name:'标题',value:'样例草稿'},{name:'地点',value:'西湖'}];
function fixture(t,change) {
  const servers=new AppBrowserServers({environment:{PINKIE_BROWSER_DESK:'1'},memoryFile:'',systemBrowser:true});
  t.after(()=>servers.dispose());
  const tool=createAppBrowserTool({sessionKey:'agent:main:drafts'},{servers});
  const el=fields.map(({name},i)=>({name,role:'textbox',ref:'e'+i,value:'',draftReady:true,draftMax:50}));
  const calls=[];
  servers.request=async(action,p)=>{
    assert.equal(p.focus,false);
    assert.equal(p.tabId,tabId);
    assert.ok(['type','snapshot'].includes(action));
    assert.equal(p.submit,undefined);
    assert.equal(p.text,undefined);
    calls.push(action);
    const result={url,tabId,snapshotId:'doc:'+calls.length,elements:el};
    const override=change?.({result,el,p,n:calls.length,action});
    if(override)return override;
    if(action==='type'){
      assert.equal(p.observe,false);
      const node=el.find(e=>e.ref===p.ref);
      assert.equal(node.value,'');
      assert.equal(node.name,p.draftWrite.name);
      node.value=p.draftWrite.value;
      result.draftWritten=true;
    }
    return {ok:true,result};
  };
  const run=(params={},signal)=>tool.execute('t',{action:'fast',template:'draft',url,tabId,fields,...params},signal);
  return {calls,run,el};
}
test('draft: malformed and mixed requests rejected without requests, full page checked before the first write',async t=>{
  const {run,calls}=fixture(t);
  for(const params of [{tabId:''},{url:''},{fields:[]},{fields:[fields[0],fields[0]]},{fields:[{name:'银行卡号',value:'1'}]},
    {submitName:'发布'},{pages:[{url}]},{steps:[{action:'click',name:'go'}]},{goal:'a'},{vision:true}])
    assert.equal((await run(params)).isError,true);
  assert.equal(calls.length,0);
  for(const patch of [{disabled:true},{draftReady:false},{ref:'e0'},{protected:true},{value:'已有内容'},{draftMax:1},{name:'标题'}]){
    const f=fixture(t,({el})=>{Object.assign(el[1],patch);});
    assert.equal((await f.run()).isError,true);
    assert.deepEqual(f.calls,['snapshot']);
  }
  for(const patch of [{tabId:'other'},{url:url+'?new'},{manual:true},{paused:true},{truncated:true},{frames:[{}]},{text:'支付'}]){
    const f=fixture(t,({result})=>{Object.assign(result,patch);});
    assert.equal((await f.run()).isError,true);
    assert.deepEqual(f.calls,['snapshot']);
  }
});
test('draft: rebind once only on explicit DOM pre-write refusal; read all siblings after each mutation',async t=>{
  const {run,calls,el}=fixture(t,({n,el})=>{
    if(n===2){el[0].ref='replaced';return {ok:true,result:{url,tabId,draftChanged:true}};}
    if(n===5)el[1].ref='another';
  });
  const r=await run();
  assert.equal(r.isError,false);
  assert.equal(r.details.pages[0].recovered,1);
  assert.deepEqual(el.map(e=>e.value),fields.map(f=>f.value));
  assert.deepEqual(calls,['snapshot','type','snapshot','type','snapshot','type','snapshot']);
  assert.doesNotMatch(JSON.stringify(r),/样例草稿|西湖/);
});
test('draft: never replay on uncertain delivery, changed document, new sibling content or repeated instability',async t=>{
  for(const failure of ['unknown','ack','edited','doc','unstable','cancel']){
    const ctl=new AbortController();
    const {run,calls}=fixture(t,({n,el,action,result})=>{
      if(action==='type'&&failure==='unstable')return {ok:true,result:{tabId,url,draftChanged:true}};
      if(n===2&&failure==='unknown')return {ok:false,reason:'样例草稿'};
      if(n===2&&failure==='ack')return {ok:true,result:{url,tabId,typed:true}};
      if(n===2&&failure==='cancel')ctl.abort();
      if(n===3&&failure==='edited')el[1].value='自己输入';
      if(n===3&&failure==='doc')result.snapshotId='new:1';
    });
    const result=await run({},ctl.signal);
    assert.equal(result.isError,true);
    assert.equal(calls.filter(s=>s==='type').length,failure==='unstable'?2:1);
    assert.doesNotMatch(JSON.stringify(result),/样例草稿|自己输入/);
    assert.equal(result.details.pages[0].mayHaveExecuted,failure!=='unstable');
  }
});

test('draft: one same-document read while fields load; reject ambiguity, edits and changed documents',async t=>{
  for(const mode of ['loading','late','missing','changed','cleared','conflict','ambiguous','pause']){
    const ctl=new AbortController();
    const f=fixture(t,({n,el,result})=>{
      if(n===1){
        if(mode==='loading')result.loading=true;
        else result.elements=el.slice(0,1);
        if(mode==='cleared')el[0].value=fields[0].value;
        if(mode==='conflict')el[0].value='private';
        if(mode==='ambiguous')result.elements=[el[0],el[0]];
        if(mode==='pause')queueMicrotask(()=>ctl.abort());
      }
      if(n===2){
        if(mode==='cleared')el[0].value='';
        if(mode==='changed')result.snapshotId='other:2';
        if(mode==='missing')result.elements=el.slice(0,1);
      }
    });
    const response=await f.run({},ctl.signal);
    const success=mode==='loading'||mode==='late';
    assert.equal(response.isError,!success,mode);
    assert.deepEqual(f.calls.slice(0,2),['conflict','ambiguous','pause'].includes(mode)?['snapshot']:['snapshot','snapshot']);
    assert.equal(f.calls.filter(c=>c==='type').length,success?2:0,mode);
    if(success)assert.equal(response.details.pages[0].recovered,1);
  }
});
test('draft: lost third acknowledgement only rechecks the original document; never assume failure or send the fourth edit',async t=>{
  const list=[...fields,{name:'城市',value:'杭州'},{name:'日期',value:'本周六'}];
  for(const mode of ['matched','empty','unavailable','pause','manual','different']){
    const ctl=new AbortController();
    const f=fixture(t,({n,el,result})=>{
      if(n===6){
        if(mode==='pause')ctl.abort();
        if(mode==='manual')return {ok:false,result:{manual:true}};
        if(mode==='different')return {ok:false,result:{tabId:'other'}};
        if(mode==='matched')el[2].value=list[2].value;
        throw new DOMException('timeout','TimeoutError');
      }
      if(n===7&&mode==='unavailable')result.snapshotId='new:7';
    });
    for(let i=2;i<4;i++)f.el.push({...f.el[0],ref:'e'+i,name:list[i].name});
    const r=await f.run({fields:list},ctl.signal);
    const page=r.details.pages[0];
    assert.ok(r.isError&&page.mayHaveExecuted);
    assert.equal(page.written,2);
    assert.equal(f.el[3].value,'');
    assert.equal(f.calls.filter(c=>c==='type').length,3);
    if(['pause','manual','different'].includes(mode)){
      assert.equal(f.calls.length,6);
      assert.equal(page.recheck,undefined);
    }else{
      assert.equal(f.calls.length,7);
      assert.equal(f.calls.at(-1),'snapshot');
      assert.deepEqual(page.recheck,{fieldIndex:3,state:mode});
    }
    assert.doesNotMatch(JSON.stringify(r),/杭州|本周六|西湖|样例草稿/);
  }
});

test('a phone takeover between draft writes invalidates the batch even after immediate handback',async t=>{
  const live=createLiveScreen({worker:{stop(){}},interruptBrowser:interruptBrowserTasks});
  const user={who:'test'};
  const f=fixture(t,({n})=>{
    if(n===2)setTimeout(()=>{
      live.control({action:'take'},user);
      live.control({action:'release'},user);
    },10);
  });
  const r=await f.run();
  assert.equal(r.isError,true);
  assert.equal(r.details.pages[0].mayHaveExecuted,true);
  assert.deepEqual(f.calls,['snapshot','type']);
  assert.equal(f.el[1].value,'');
  assert.equal(f.el[0].value,fields[0].value);
  assert.equal((await f.run({fields:[fields[0]]})).details.pages[0].written,0);
});
