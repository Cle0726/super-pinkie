import test from 'node:test';
import assert from 'node:assert/strict';
import {AppBrowserServers,createAppBrowserTool} from '../services/mode-architecture/app-browser.mjs';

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
