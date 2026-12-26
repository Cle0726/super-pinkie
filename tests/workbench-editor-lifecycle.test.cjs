const test=require('node:test'),assert=require('node:assert/strict');
const {loadWorkbenchHost,hostWrappers}=require('./helpers/native-workbench-host.cjs');
test.before(loadWorkbenchHost);
const owner='compiled native Workbench';
test(owner+': pending, preview and page tabs close safely before Monaco exists',()=>{
  const tabs=[{path:'a.c',kind:'pending'},{path:'b.png',kind:'image'},{path:'page:settings',kind:'page'}],disposed=[];
  const ctx={state:{tabs,active:'a.c'},editor:null,diffEditor:null,disposeTab:t=>disposed.push(t.path),persistTabs(){},renderTabs(){},renderCrumbs(){},renderWelcome(){}};
  hostWrappers(ctx).closeAllTabs(true);
  assert.deepEqual(disposed,['a.c','b.png','page:settings']);assert.equal(ctx.state.tabs.length,0);
});
test(owner+': an attached text model is still detached before disposal',()=>{
  const model={},events=[],ctx={state:{tabs:[{path:'a.c',model,kind:'text'},{path:'b.png',kind:'image'}],active:'a.c'},editor:{getModel:()=>model,setModel:value=>events.push(value===null?'detach':'attach')},diffEditor:null,disposeTab:t=>events.push('dispose:'+t.path),persistTabs(){},renderTabs(){},renderCrumbs(){},renderWelcome(){}};
  hostWrappers(ctx).closeAllTabs(true);assert.deepEqual(events,['detach','dispose:a.c','dispose:b.png']);
});
test(owner+': the send context can change roots with unloaded tabs and no editor',{timeout:90_000},async()=>{
  const {terminalBrowser,openWorkbenchTerminalFixture}=await import('./helpers/native-workbench-term.mjs');
  const key='agent:learning:editor-lifecycle';
  const page=await openWorkbenchTerminalFixture(await terminalBrowser(),{A:'agent:learning:previous',root:'/previous'});
  try {
    const proof=await page.evaluate(async key=>{
      const wb=window.__pinkieWorkbench,state=wb.state,calls=[],closed=[];
      if(wb.getEditor?.()||wb.editor)throw Error('Monaco editor must not be loaded');
      // Keep the exact original host closeAllTabs callback, recording each
      // disposed pending/image tab at its actual native owner boundary.
      const owner=window.Pinkie.workbench.tabLifecycle;
      Object.defineProperty(window.Pinkie.workbench,'tabLifecycle',{configurable:true,enumerable:true,value:{
        ...owner,closeAllTabs(ctx,force){return owner.closeAllTabs({...ctx,disposeTab(tab){closed.push(tab.path);return ctx.disposeTab(tab);}},force);}
      }});
      const bridge=window.__laolaoSidebar,request=bridge.gwRequest;
      bridge.gwRequest=function(method,params,...args){
        calls.push({method,params});
        if(method==='pinkie.fs.status')return Promise.resolve({root:'/current',agentId:'learning',name:'current',bound:true,unrestricted:false,terminal:{enabled:true}});
        return request.call(this,method,params,...args);
      };
      Object.assign(state,{key:'agent:learning:previous',root:'/previous',info:null,tabs:[{path:'a.c',name:'a.c',kind:'pending'},{path:'b.png',name:'b.png',kind:'image'}],active:'a.c'});
      history.pushState(null,'','/chat?session='+encodeURIComponent(key));
      await wb.flushContext(key);
      return {closed,root:state.root,published:calls.find(c=>c.method==='pinkie.workbench.context'&&c.params.forMessage)};
    },key);
    assert.deepEqual(proof.closed,['a.c','b.png']);assert.equal(proof.root,'/current');
    const published=proof.published;assert.ok(published);assert.equal(published.params.sessionKey,key);assert.equal(published.params.active,true);assert.equal(published.params.activeFile,null);assert.equal(published.params.root,'/current');
  } finally {await page.close();}
});
