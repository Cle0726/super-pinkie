import assert from 'node:assert/strict';
import {test} from 'node:test';
import {installRealControlUi, startRealUiServer, launchRealBrowser} from './visual/lib/real-harness.mjs';

const CUR='agent:main:dashboard:notify-current';
const BG='agent:main:dashboard:notify-background';
const TEXT='清单整理好了，放在 docs/release.md。';
const mode='chat';

async function run(browser,server,{route='/settings/general', permission='granted', hidden=true,duration=70000,key=BG}) {
  const page=await browser.newPage({viewport:{width:820,height:580},serviceWorkers:'block',reducedMotion:'reduce'});
  try {
    await page.addInitScript(({CUR,BG,permission,hidden,mode})=>{
      const orig=Date.now.bind(Date);let offset=0;
      Date.now=()=>orig()+offset;
      window.__notifyAdvance=ms=>{offset+=ms};
      const trace=window.__notifyTrace={notes:[],attention:[],permissionPrompts:0};
      window.Notification=class extends EventTarget{
        static permission=permission;
        static requestPermission(){trace.permissionPrompts++;return Promise.resolve(permission)}
        constructor(title,{body}){super();trace.notes.push({title,body})}
        close(){}
      };
      window.webkit={messageHandlers:{laolaoWindowControl:{postMessage:value=>trace.attention.push(value)}}};
      Object.defineProperty(document,'hidden',{configurable:true,value:hidden});
      localStorage.setItem('pinkie.motion.reduce.v1','1');
      localStorage.setItem('laolao:active-mode',mode);
      localStorage.setItem('laolao.workspaceMode.v1',mode);
      localStorage.setItem('openclaw.i18n.locale','zh-CN');
      const gatewayUrl=location.origin.replace(/^http/,'ws');
      const settings=JSON.stringify({gatewayUrl,token:'notify-fixture',sessionKey:CUR,lastActiveSessionKey:CUR,themeMode:'light'});
      localStorage.setItem('openclaw.control.settings.v1',settings);
      localStorage.setItem('openclaw.control.settings.v1:'+gatewayUrl,settings);
      localStorage.setItem('openclaw.control.currentGateway.v1:'+gatewayUrl,gatewayUrl);
      sessionStorage.setItem('laolao:startup-home-seen','1');
      window.__fakeExtraSessions=[{key:CUR,sessionId:'notify-current',label:'当前会话',agentId:'main'},{key:BG,sessionId:'notify-bg',label:'整理发布清单',agentId:'main'}];
    },{CUR,BG,permission,hidden,mode});
    const errors=[];
    page.on('pageerror',err=>errors.push(err.message));
    await page.goto(server.origin+route+'?session='+encodeURIComponent(CUR),{waitUntil:'load'});
    await page.waitForFunction(()=>window.__pinkieRunNotify&&document.querySelector('openclaw-app-shell')&&!document.querySelector('#laolao-splash')&&[...window.__fake.state.sockets].some(s=>s.readyState===1));
    // Installer fake Windows bridge may replace the early webkit object; bind
    // the synthetic sink after load, before any test event.
    await page.evaluate(() => {
      window.webkit={messageHandlers:{...window.webkit?.messageHandlers,laolaoWindowControl:{postMessage:value=>window.__notifyTrace.attention.push(value)}}};
    });
    // Observe actual page owner and DOM; no manually authored notification engine.
    const installed=await page.evaluate(()=>({native:window.__pinkieRunNotify[Symbol.for('cle-core.run-notify.native')]===true,chatMounted:!!document.querySelector('openclaw-chat-pane'),pathname:location.pathname}));
    await page.waitForFunction(k=>!!document.querySelector('[data-session-key="'+k+'"]'),key);
    const before=await page.evaluate(()=>document.title);
    const fire=(event,payload)=>page.evaluate(({event,payload})=>{
      for(const socket of window.__fake.state.sockets) if(socket.readyState===1)socket._event(event,payload);
    },{event,payload:{sessionKey:key,runId:'notify-r1',...payload}});
    await fire('agent',{stream:'lifecycle',data:{phase:'start'}});
    await page.waitForFunction(k=>document.querySelector('[data-session-key="'+k+'"]')?.getAttribute('data-pinkie-run')==='running',key);
    await page.evaluate(ms=>window.__notifyAdvance(ms),duration);
    const final={state:'final',message:{role:'assistant',content:[{type:'text',text:TEXT+'另外补了两条。'}]}};
    await fire('chat',final);
    await fire('chat',final);
    // The final is synchronous in both transports; sidebar Lit render and
    // legacy notification marks may reconcile on a later frame.
    await page.waitForFunction(k=>document.querySelector('[data-session-key="'+k+'"]')?.getAttribute('data-pinkie-run')!=='running',key);
    await page.waitForTimeout(500);
    const result=await page.evaluate(k=>({trace:structuredClone(window.__notifyTrace),mark:document.querySelector('[data-session-key="'+k+'"]')?.getAttribute('data-pinkie-run'),title:document.title}),key);
    return {...installed,before,...result,errors};
  } finally { await page.close(); }
}

test('native run-notify cold Settings and Chat host deliver exactly one granted long background notification; short/denied do not prompt', {timeout:120000}, async t=>{
  const installed=installRealControlUi();
  let server,browser;
  t.after(async()=>{try{await browser?.close();}finally{try{await server?.close();}finally{installed.cleanup();}}});
  server=await startRealUiServer({controlUiDir:installed.controlUiDir,runDir:installed.runDir,ports:[0]});
  assert.notEqual(server.port,18789);
  browser=await launchRealBrowser();
  for(const route of ['/settings/general','/chat']){
    const result=await run(browser,server,{route});
    assert.equal(result.native,true,route);
    assert.equal(result.chatMounted,route==='/chat',route);
    assert.equal(result.trace.permissionPrompts,0);
    assert.deepEqual(result.trace.notes,[{title:'整理发布清单',body:TEXT}],route);
    assert.equal(result.trace.attention.filter(m=>m.action==='attention').length,1);
    assert.equal(result.mark,'unread');
    assert.match(result.title,/^✓ /);
    assert.deepEqual(result.errors,[]);
  }
  for(const options of [{duration:10000},{permission:'denied'}]){
    const result=await run(browser,server,options);
    assert.equal(result.native,true);
    assert.deepEqual(result.trace.notes,[]);
    assert.equal(result.trace.permissionPrompts,0);
    assert.equal(result.mark,'unread');
    assert.match(result.title,/^✓ /);
    assert.deepEqual(result.errors,[]);
  }
  for(const options of [{route:'/settings/general',hidden:false},{route:'/chat',hidden:false},{route:'/chat',hidden:false,key:CUR}]){
    const result=await run(browser,server,options);
    assert.deepEqual(result.trace.notes,[]);
    assert.equal(result.trace.attention.length,0);
    assert.equal(result.trace.permissionPrompts,0);
    assert.equal(result.title,result.before);
    assert.equal(result.mark,options.key===CUR?null:'unread');
    assert.deepEqual(result.errors,[]);
  }
});
