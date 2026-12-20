import test from 'node:test';
import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
import {appBrowserTimeout,AppBrowserServers,createAppBrowserTool} from '../services/mode-architecture/app-browser.mjs';
import {browserAnalyst} from '../services/mode-architecture/browser-performance.mjs';

test('cold tab creation has the same budget as open, without extending other requests',()=>{
  assert.equal(appBrowserTimeout('tab',{op:'new'}),appBrowserTimeout('open'));
  assert.equal(appBrowserTimeout('tab',{op:'new',timeout_ms:60000}),30000);
  assert.equal(appBrowserTimeout('tab',{op:'new',timeout_ms:750}),750);
  for(const op of ['list','switch','close']) assert.equal(appBrowserTimeout('tab',{op}),15000);
});

const steps=[{action:'type',name:'关键词',text:'secret-term'},{action:'click',name:'查找'},{action:'wait',text:'结果'}];
const pages=[{url:'https://one.test/find?q=private'},{url:'https://two.test/find',engine:'chromium'}];
function setup(t,override){
  const servers=new AppBrowserServers({environment:{PINKIE_BROWSER_DESK:'1'},memoryFile:'',systemBrowser:false});
  t.after(()=>servers.dispose());
  const tool=createAppBrowserTool({sessionKey:'agent:learning:perf'},{servers});
  const events=[],tabs=new Map();
  servers.request=async(action,p,{signal}={})=>{
    assert.ok(p.deskOwner && p.focus===false);
    const tabId=p.tabId||'tab'+(tabs.size+1);
    if(!tabs.has(tabId))tabs.set(tabId,{url:p.url||'https://one.test/find',engine:p.engine||'webkit',tabId,clicked:false});
    const tab=tabs.get(tabId);
    events.push({action,tabId,...p});
    const original=await override?.({action,p,tab,events,signal});
    if(original)return original;
    if(action==='click')tab.clicked=true;
    const elements=[{ref:'k'+tabId,name:'关键词',role:'textbox',value:'private'},{ref:'b'+tabId,name:'查找',role:'button'}];
    return {ok:true,result:{...tab,elements,text:tab.clicked?'结果 12':'查询',title:'公开信息'}};
  };
  const run=(p={},signal)=>tool.execute('id',{action:'fast',pages,steps,...p},signal).then(x=>x.details);
  return {servers,run,tool,events};
}
test('separate pages overlap, preserve order, pin refs and reuse only verified paths with fresh inputs',async t=>{
  let live=0,peak=0;
  const {run,events,servers}=setup(t,async({action,tab})=>{
    if(action==='tab'){peak=Math.max(peak,++live);await delay(tab.engine==='chromium'?2:22);live--;}
  });
  const first=await run();
  assert.equal(first.ok,true);
  assert.equal(peak,2);
  assert.deepEqual(first.pages.map(p=>p.engine),['webkit','chromium']);
  assert.ok(first.pages.every(p=>p.remembered&&p.page.text==='结果 12'));
  assert.doesNotMatch(JSON.stringify([first,servers.memory.load()]),/private|secret-term/);
  const second=await run({steps:[{...steps[0],text:'new'},...steps.slice(1)]});
  assert.deepEqual(second.pages.map(p=>p.recipe),first.pages.map(p=>p.remembered));
  for(const ev of events.filter(e=>e.action==='type'||e.action==='click')){
    assert.equal(ev.ref,(ev.action==='type'?'k':'b')+ev.tabId);
  }
  assert.deepEqual(events.filter(e=>e.action==='type').map(e=>e.text),['secret-term','secret-term','new','new']);
});
test('invalid or duplicate targets are rejected before the first request',async t=>{
  const {run,events}=setup(t);
  for(const bad of [[pages[0],pages[0]],[...pages,{url:'file:///tmp/x'}],[{tabId:'t',url:'https://example.com'}],Array(5).fill(pages[0])]){
    assert.equal((await run({pages:bad})).ok,false);
  }
  for(const step of [{action:'click',name:'下单'},{action:'type',name:'名字',text:'ok',submit:true},{action:'eval'}]){
    assert.equal((await run({steps:[step]})).ok,false);
  }
  assert.equal(events.length,0);
});
test('delayed control is relocated, offline GET retries once and a possibly executed click never repeats',async t=>{
  const {run,events,servers}=setup(t,({action,p,tab})=>{
    if(action==='tab'&&tab.engine==='webkit')return {ok:false,result:{...tab,loadFailed:true}};
    if(action==='tab')return {ok:true,result:{...tab,elements:[]}};
    if(action==='click'&&tab.engine==='webkit')return {ok:false,reason:'timeout',mayHaveExecuted:true};
  });
  const out=await run();
  assert.equal(out.ok,false);
  assert.deepEqual(out.pages.map(p=>p.recovered),[['reload'],['locate']]);
  assert.equal(out.pages[0].mayHaveExecuted,true);
  assert.deepEqual(out.pages[0].completed,['type']);
  assert.ok(out.pages[1].ok);
  assert.equal(events.filter(e=>e.action==='click').length,2);
  servers.memory.flushSession('agent:learning:perf');
  assert.equal(servers.memory.recipes('one.test/find').length,0);
});
test('paused, cross-origin and password pages never send images or execute writes',async t=>{
  for(const state of [{paused:true},{manual:true},{elements:[{protected:true}]}]){
    const {run,events,servers}=setup(t,({tab})=>({ok:true,result:{...tab,...state}}));
    let reads=0;
    servers.analyse=()=>{reads++};
    assert.equal((await run()).ok,false);
    assert.equal((await run({steps:[],vision:true})).ok,false);
    assert.ok(events.every(e=>e.action==='tab'||e.action==='snapshot'));
    assert.equal(reads,0);
  }
  const {run,events}=setup(t,({tab})=>({ok:true,result:{...tab,url:'https://unexpected.test/',elements:[]}}));
  assert.equal((await run()).ok,false);
  assert.ok(events.every(e=>e.action==='tab'));
});
test('a pinned batch excludes the same tab and implicit writes, not an independent tab, even after abort',async t=>{
  const {tool,run}=setup(t,async({action,tab})=>{if(action==='wait'&&tab.tabId==='a')await delay(50)});
  const abort=new AbortController();
  const pending=run({pages:[{tabId:'a'}]},abort.signal);
  await delay(5);
  const batch=tabId=>tool.execute('2',{action:'batch',tabId,steps:[{action:'wait',ms:2}]});
  assert.equal((await batch('a')).isError,true);
  assert.equal((await batch('b')).isError,false);
  assert.equal((await tool.execute('3',{action:'click',name:'查找'})).isError,true);
  abort.abort();
  assert.equal((await pending).ok,false);
  assert.equal((await batch('a')).isError,false);
});
test('reader gets a small context without values, rejects redirects and returns only cited lines',async()=>{
  const provider={baseUrl:'http://127.0.0.1:1467/v1',apiKey:'fake',models:[{id:'workbuddy/deepseek-v4.1-flash'}]};
  const analyse=browserAnalyst(()=>({models:{providers:{mm:provider}}}),{fetchImpl:async(url,p)=>{
    assert.equal(p.redirect,'error');
    assert.doesNotMatch(p.body,/secret|private|cookie/);
    assert.equal(JSON.parse(p.body).model,provider.models[0].id);
    return {ok:true,json:async()=>({choices:[{message:{content:'[1,1,100]'}}]})};
  }});
  const arg={page:{text:'A\nB',url:'https://x/?cookie',elements:[{value:'secret',name:'private'}]},goal:'read',signal:new AbortController().signal};
  assert.deepEqual((await analyse(arg)).excerpts,['B']);
  provider.baseUrl='https://outside.invalid';
  await assert.rejects(analyse(arg),/本机/);
});

test('browser hint is per turn, preserves normal chat and cannot carry page content into the prompt',async()=>{
  const {browserTurnHint}=await import('../services/mode-architecture/browser-performance.mjs');
  assert.equal(browserTurnHint('我想学画画'),undefined);
  assert.equal(browserTurnHint('请打开 https://example.test/ 登录'),undefined);
  const chart=browserTurnHint('请到 https://example.test/?key=hidden 看画布上的数字');
  assert.match(chart.appendSystemContext,/vision/);
  assert.doesNotMatch(chart.appendSystemContext,/hidden|example\.test/);
  assert.match(browserTurnHint('用内置浏览器并行检查三个页面').appendSystemContext,/pages/);
});
test('a blank chart is read from a viewport image once, a text request falls back to the original page',async t=>{
  const {mkdtempSync,writeFileSync,rmSync}=await import('node:fs');
  const dir=mkdtempSync(process.platform==='win32'?(await import('node:os')).tmpdir()+'/pinkie-snapshot-':'/tmp/pinkie-snapshot-');
  if(process.platform==='win32'){
    const old=process.env.PINKIE_BROWSER_SNAPSHOTS;
    process.env.PINKIE_BROWSER_SNAPSHOTS=dir;
    t.after(()=>{if(old)process.env.PINKIE_BROWSER_SNAPSHOTS=old;else delete process.env.PINKIE_BROWSER_SNAPSHOTS;});
  }
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const file=dir+'/abc123.png';
  writeFileSync(file,Buffer.from('89504e470d0a1a0a','hex'));
  const {run,events,servers}=setup(t,({action,tab})=>{
    if(action==='screenshot')return {ok:true,result:{...tab,path:file}};
    return {ok:true,result:{...tab,elements:[],text:tab.url.includes('one.test')?'':'备选文字'}};
  });
  servers.analyse=async({image})=>{
    if(!image)throw Error('reader unavailable');
    return {source:'viewport',visual:'42'};
  };
  const out=await run({steps:[],goal:'数字'});
  assert.ok(out.ok);
  assert.equal(out.pages[0].page.visual,'42');
  assert.equal(out.pages[1].page.text,'备选文字');
  assert.deepEqual(out.pages[1].recovered,['page-text']);
  assert.equal(events.filter(e=>e.action==='screenshot').length,1);
  assert.doesNotMatch(JSON.stringify(out),/snapshot-|iVBOR/);
});
test('a single chart is included once as an image, and never in the metadata, URLs or saved steps',async t=>{
  const {mkdtempSync,writeFileSync,rmSync,existsSync}=await import('node:fs');
  const dir=mkdtempSync(process.platform==='win32'?(await import('node:os')).tmpdir()+'/pinkie-snapshot-':'/tmp/pinkie-snapshot-');
  if(process.platform==='win32'){
    const old=process.env.PINKIE_BROWSER_SNAPSHOTS;
    process.env.PINKIE_BROWSER_SNAPSHOTS=dir;
    t.after(()=>{if(old)process.env.PINKIE_BROWSER_SNAPSHOTS=old;else delete process.env.PINKIE_BROWSER_SNAPSHOTS;});
  }
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const file=dir+'/abc123.png';
  writeFileSync(file,Buffer.from('89504e470d0a1a0a','hex'));
  const {tool,servers,events}=setup(t,({action,tab})=>({ok:true,result:{...tab,elements:[],text:'',
    ...(action==='screenshot'?{path:file}:{})}}));
  servers.analyse=async({image})=>({model:'test',visual:image?'42':'missing'});
  const result=await tool.execute('chart',{action:'fast',url:pages[0].url,vision:true,goal:'读图'});
  assert.equal(result.details.ok,true);
  assert.equal(result.details.pages[0].analysis.visual,'42');
  assert.deepEqual(result.content.map(c=>c.type),['text','image']);
  assert.equal(result.content[1].mimeType,'image/png');
  assert.match(result.content[1].data,/^iVBOR/);
  assert.doesNotMatch(result.content[0].text+JSON.stringify(servers.memory.load()),/iVBOR|snapshot-|private/);
  assert.equal(events.filter(e=>e.action==='screenshot').length,1);
  assert.equal(existsSync(file),false);
});
test('fast visual analysis stops before screenshots on prefilled forms or redirected origins',async t=>{
  for(const state of [{elements:[{name:'Address',value:'private'}]},{url:'https://other.test',elements:[]}]){
    const {run,events}=setup(t,({tab})=>({ok:true,result:{...tab,...state}}));
    const result=await run({pages:[pages[0]],vision:true,steps:[]});
    assert.equal(result.ok,false);
    assert.deepEqual(events.map(e=>e.action),['tab']);
  }
});

test('search template reuses verified names, not stale refs, values, or a duplicated search',async t=>{
  const {tool,events,servers}=setup(t);
  const search=query=>tool.execute('s',{action:'fast',template:'search',url:pages[0].url,query,expect:'结果'});
  const first=(await search('private-term')).details.pages[0];
  assert.ok(first.ok && first.remembered);
  assert.deepEqual(events.map(e=>e.action),['tab','type','click','wait','snapshot']);
  const second=(await search('new-term')).details.pages[0];
  assert.equal(second.recipe,first.remembered);
  assert.deepEqual(events.filter(e=>e.action==='type').map(e=>e.text),['private-term','new-term']);
  assert.doesNotMatch(JSON.stringify(servers.memory.load()),/private-term|new-term|private/);
});
test('four independent comparisons reuse the first observation, report missing fields and avoid model round trips',async t=>{
  const {tool,events,servers}=setup(t,({tab})=>({ok:true,result:{...tab,
    observation:{title:'市民中心',text:'开放时间\n8:00–18:00\n票价：10 元',elements:[]}}}));
  let calls=0;
  servers.analyse=()=>{calls++;};
  const targets=Array.from({length:4},(_,i)=>({url:'https://site.test/'+i}));
  const {details}=await tool.execute('s',{action:'fast',template:'compare',pages:targets,columns:['开放时间','票价','电话']});
  assert.ok(details.ok);
  assert.equal(calls,0);
  assert.equal(details.requests,4);
  assert.deepEqual(events.map(e=>e.action),['tab','tab','tab','tab']);
  for(const page of details.pages){
    assert.deepEqual(page.fields['开放时间'],['开放时间 8:00–18:00']);
    assert.deepEqual(page.missing,['电话']);
  }
});
test('ambiguous search controls, pre-existing markers and multi-site writes stop before input',async t=>{
  const {tool,events}=setup(t,({tab})=>({ok:true,result:{...tab,text:'结果',elements:[
    {role:'textbox',name:'关键词',ref:'1'},{role:'button',name:'搜索',ref:'2'},{role:'button',name:'搜索',ref:'3'}
  ]}}));
  for(const targets of [pages,pages.slice(0,1)]){
    const {details}=await tool.execute('s',{action:'fast',template:'search',pages:targets,query:'books',expect:'结果'});
    assert.equal(details.ok,false);
  }
  assert.deepEqual(events.map(e=>e.action),['tab']);
});
