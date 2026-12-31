import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtempSync,rmSync,readFileSync} from 'node:fs';
import http from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createInterface} from 'node:readline';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {AppBrowserServers,browserViewFields,createAppBrowserTool} from '../services/mode-architecture/app-browser.mjs';

const source=fileURLToPath(new URL('../desktop/macos/pinkie/Sources/',import.meta.url));
function temp(t) {
  const dir=mkdtempSync(join(tmpdir(),'pinkie-desk-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  return dir;
}
function desk(t) {
  const memoryFile=join(temp(t),'memory.json');
  const servers=new AppBrowserServers({environment:{PINKIE_BROWSER_DESK:'1'},memoryFile,systemBrowser:false});
  const calls=[];
  servers.request=async(action,fields)=>{
    calls.push({action,...fields});
    return {ok:true,result:{tabId:fields.tabId||fields.deskMode+'-tab',url:fields.url,background:true}};
  };
  const tool=sessionKey=>createAppBrowserTool({sessionKey},{servers});
  return {tool,servers,calls,memoryFile};
}
test('desktop session identity and focus come from the gateway, and a batch stays on its original tab',async t=>{
  const {tool,calls}=desk(t);
  const a=tool('agent:learning:a'),b=tool('agent:learning:b');
  assert.deepEqual(a.parameters.properties.engine.enum,['webkit','chromium','auto']);
  const steps=[{action:'click',selector:'#ok',tabId:'other',deskOwner:'other',focus:true}];
  const result=await a.execute('1',{action:'batch',url:'https://example.org',engine:'chromium',steps});
  assert.equal(result.isError,false);
  assert.equal(calls[0].engine,'chromium');
  assert.equal(calls[1].tabId,'learning-tab');
  assert.equal(calls[2].tabId,'learning-tab');
  assert.ok(calls.every(c=>c.focus===false && c.deskOwner===calls[0].deskOwner));
  await b.execute('2',{action:'tab',op:'list',deskOwner:calls[0].deskOwner});
  assert.notEqual(calls.at(-1).deskOwner,calls[0].deskOwner);
  assert.equal((await tool('').execute('0',{action:'status'})).isError,true);
});

for (const systemBrowser of [false,true]) test(`${systemBrowser?'Windows':'Mac'} routes every mode through its own desk, including unrestricted login redirects`,async t=>{
  const {tool,servers,calls}=desk(t);
  servers.systemBrowser=systemBrowser;
  const owners=new Set();
  for (const mode of ['main','learning','project','thinking','metre','unrestricted']) {
    const sessionKey='agent:'+mode+':test';
    const browser=tool(sessionKey);
    assert.ok(browser.parameters.properties.engine.enum.includes(systemBrowser?'webview2':'webkit'));
    await browser.execute('1',{action:'status',deskOwner:'injected'});
    const status=calls.at(-1);
    assert.equal(status.deskMode,mode);
    assert.match(status.deskOwner,/^[a-f0-9]{64}$/);
    owners.add(status.deskOwner);
    const opened=await browser.execute('2',{action:'open',url:'https://i.chaoxing.com/',deskOwner:'injected',focus:true});
    assert.equal(opened.isError,false);
    assert.equal(calls.at(-1).deskOwner,status.deskOwner);
    assert.equal(calls.at(-1).focus,false);
    assert.equal(browserViewFields(sessionKey,opened.details.tabId,servers.environment).deskOwner,status.deskOwner);
  }
  assert.equal(owners.size,6);
});
test('independent sessions can work concurrently, overlapping writes within one batch are rejected', async t=>{
  const {tool,servers}=desk(t);
  const a=tool('agent:main:one'),b=tool('agent:main:two');
  let resolve;
  const wait=new Promise(r=>{resolve=r});
  const request=servers.request;
  servers.request=async(action,fields)=>{if(action==='wait')await wait;return request(action,fields)};
  const busy=a.execute('1',{action:'batch',steps:[{action:'wait',ms:50}]});
  const click={action:'click',selector:'#ok'};
  assert.equal((await a.execute('2',click)).isError,true);
  assert.equal((await b.execute('3',click)).isError,false);
  resolve();
  assert.equal((await busy).isError,false);
});
test('memory keeps steps per tab, removes query strings and never saves typed values', async t=>{
  const {tool,memoryFile,calls}=desk(t);
  const a=tool('agent:learning:memory');
  await a.execute('1',{action:'open',tabId:'a',url:'https://example.org/page?q=do-not-save'});
  const saved=await a.execute('2',{action:'batch',tabId:'a',remember:'测试',steps:[
    {action:'type',selector:'#word',text:'private-value'}, {action:'click',selector:'#verify'}]});
  assert.ok(saved.details.remembered.id);
  assert.doesNotMatch(readFileSync(memoryFile,'utf8'),/private-value|do-not-save/);
  await a.execute('3',{action:'tab',op:'new',url:'https://example.org/two'});
  assert.deepEqual((await a.execute('4',{action:'recipes'})).details.known,[]);
  await a.execute('5',{action:'tab',op:'switch',tabId:'a'});
  assert.equal((await a.execute('6',{action:'recipes'})).details.known.length,1);
  const replay=await a.execute('7',{action:'replay',recipe:saved.details.remembered.id,vars:{'#word':'fresh-value'}});
  assert.equal(replay.isError,false);
  assert.equal(calls.findLast(c=>c.action==='type').text,'fresh-value');
});

const runtime=process.env.PINKIE_TEST_MAC_RUNTIME;
test('real isolated Chromium page, private preview, manual handoff, guarded clicks and independent tabs',
  {skip:!runtime,timeout:40000},async t=>{
    // Chromium keeps the profile locked until exit on Windows. Clean it last.
    const dir=mkdtempSync(join(tmpdir(),'pinkie-desk-'));
    const server=http.createServer((req,res)=>{
      res.setHeader('Content-Type','text/html; charset=utf-8');
      res.end('<title>Ready</title><input id="word"><button id="go" onclick="document.title=word.value">Test</button>'+
        '<button id="danger" onclick="document.title=42">删除</button><input type=password id="pass">');
    });
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    t.after(()=>{server.close();server.closeAllConnections();});
    const url='http://127.0.0.1:'+server.address().port;
    const proc=spawn(join(runtime,'bin/node'),[join(source,'BrowserChromium.mjs'),runtime,dir],{stdio:['pipe','pipe','inherit']});
    const replies=new Map();
    createInterface({input:proc.stdout}).on('line',line=>{
      const reply=JSON.parse(line);
      replies.get(reply.id)(reply);
      replies.delete(reply.id);
    });
    const done=new Promise(resolve=>proc.once('exit',resolve));
    t.after(async()=>{
      proc.stdin.end();
      const timer=setTimeout(()=>proc.kill(),4000);
      await done;
      clearTimeout(timer);
      rmSync(dir,{recursive:true,force:true,maxRetries:5});
    });
    let next=0;
    const send=(action,fields={},tabId='a')=>new Promise(resolve=>{
      const id=++next;
      replies.set(id,resolve);
      proc.stdin.write(JSON.stringify({id,action,tabId,...fields})+'\n');
    });
    const port=server.address().port;
    // Repeated immediate retries used to race a pending chrome-error navigation.
    for(let attempt=0;attempt<3;attempt++) {
      await new Promise(resolve=>{server.close(resolve);server.closeAllConnections();});
      const failure=await send('open',{url});
      assert.equal(failure.ok,false);
      assert.match(failure.reason,/拒绝连接/);
      const failedStatus=(await send('status')).result;
      assert.equal(failedStatus.url,url+'/');
      assert.equal(failedStatus.loadFailed,true);
      assert.equal((await send('click',{selector:'#go'})).ok,false);
      await new Promise(resolve=>server.listen(port,'127.0.0.1',resolve));
      const fixed=await send('reload');
      assert.equal(fixed.ok,true,fixed.reason);
      assert.equal(fixed.result.loadFailed,false);
      assert.equal(fixed.result.title,'Ready');
    }
    const open=await send('open',{url});
    assert.equal(open.ok,true,open.reason);
    assert.ok(open.result.observation.elements.length>=4);
    await send('open',{url},'b');
    assert.ok((await send('type',{selector:'#word',text:'blue'})).ok);
    assert.ok((await send('click',{selector:'#go'})).ok);
    assert.equal((await send('status')).result.title,'blue');
    assert.equal((await send('status',{},'b')).result.title,'Ready');
    assert.match((await send('click',{selector:'#danger'})).reason,/接管/);
    assert.match((await send('type',{selector:'#pass',text:'forbidden'})).reason,/接管/);
    const jpeg=(await send('preview')).result.image;
    assert.ok(jpeg.length>100);
    assert.ok((await send('human',{event:'click',x:36,y:17})).ok);
    assert.ok((await send('human',{event:'text',text:'z'})).ok);
    assert.match((await send('snapshot')).result.elements[0].value,/z/);
    const waiting=send('wait',{ms:4000});
    await send('cancel');
    assert.equal((await waiting).ok,false);
    assert.equal((await send('status')).result.title,'blue');
    await send('close');
    assert.equal((await send('status')).ok,false);
  });

test('Mac model gets the current browser controls, concrete parameter examples and a next step based on actual state', async t=>{
  const {tool,servers}=desk(t);
  const browser=tool('agent:learning:continue');
  assert.match(browser.description,/status.*tabs/);
  assert.match(browser.description,/"action":"type".*"text"/);
  assert.doesNotMatch(browser.description,/默认确定|改用computer|侧栏打开/);
  const fields=browser.parameters.properties;
  assert.ok(!fields.action.enum.some(action=>['vpn','window','eval'].includes(action)));
  assert.deepEqual(fields.op.enum,['list','new','switch','close']);
  const current={open:true,tabId:'x',engine:'webkit',background:true,url:'https://passport2.chaoxing.com/login',title:'用户登录'};
  servers.request=async()=>({ok:true,result:{...current,tabs:[current]}});
  const check=await browser.execute('s',{action:'status'});
  assert.equal(check.details.tabId,'x');
  assert.match(check.details.message,/尚未登录.*接管.*交还/);
  servers.request=async()=>({ok:true,result:{...current,manual:true}});
  assert.match((await browser.execute('s',{action:'status'})).details.message,/不要另开/);
  servers.request=async()=>({ok:false,reason:'这个网页已暂停。'});
  assert.equal((await browser.execute('c',{action:'click',selector:'#try'})).details.nextAction,'wait-for-handoff');
  servers.request=async()=>({ok:false,reason:'目标拒绝连接。',result:{loadFailed:true,tabId:'x',engine:'chromium'}});
  const failed=await browser.execute('o',{action:'open',url:'http://127.0.0.1:4055'});
  assert.equal(failed.details.nextAction,'reload-after-recovery');
  assert.match(failed.details.hint,/reload/);
});

test('the app and evidence prompts agree on Mac background use, handoff and how to resume',async()=>{
  const previous=process.env.PINKIE_BROWSER_DESK;
  process.env.PINKIE_BROWSER_DESK='1';
  try {
    const {APP_GUIDE_RULES}=await import('../services/mode-architecture/app-guide.mjs?mac-browser-desk');
    const {WORK_STANDARD_RULES}=await import('../services/mode-architecture/evidence-rules.mjs?mac-browser-desk');
    const {METRE_BROWSER_BLOCK}=await import('../services/mode-architecture/metre-baton.mjs?mac-browser-desk');
    assert.match(APP_GUIDE_RULES,/i\.chaoxing\.com/);
    assert.match(APP_GUIDE_RULES,/靠近小窗上沿/);
    assert.match(WORK_STANDARD_RULES,/后台操作/);
    assert.doesNotMatch(WORK_STANDARD_RULES,/app_browser 或 computer 不可用用 browser|在侧栏打开/);
    assert.match(METRE_BROWSER_BLOCK,/接管/);
    assert.doesNotMatch(METRE_BROWSER_BLOCK,/默认确定/);
  } finally {
    if(previous===undefined) delete process.env.PINKIE_BROWSER_DESK;
    else process.env.PINKIE_BROWSER_DESK=previous;
  }
});

test('reload failures distinguish pause, active handoff, confirmation and legacy ambiguity', async t=>{
  const {tool,servers}=desk(t);
  const browser=tool('agent:learning:handoff');
  async function reload(reason,result) {
    servers.request=async()=>({ok:false,reason,result});
    return (await browser.execute('reload',{action:'reload',tabId:'page'})).details;
  }
  const paused=await reload('此页已暂停。',{tabId:'page',paused:true,manual:false});
  assert.equal(paused.nextAction,'wait-for-resume');
  assert.equal(paused.manual,false);
  assert.equal(paused.tabId,'page');
  assert.match(paused.hint,/继续/);
  assert.doesNotMatch(paused.hint,/接管|交还/);
  const held=await reload('本人正在操作此页。',{tabId:'page',paused:true,manual:true});
  assert.equal(held.nextAction,'wait-for-handoff');
  assert.equal(held.manual,true);
  assert.match(held.hint,/交还/);
  const confirm=await reload('请接管确认。');
  assert.match(confirm.hint,/需要本人确认/);
  assert.doesNotMatch(confirm.hint,/已暂停|已接管/);
  const legacy=await reload('这个网页已暂停或由本人接管，等交还后再观察。');
  assert.equal(legacy.nextAction,'status');
  assert.match(legacy.hint,/status/);
});
