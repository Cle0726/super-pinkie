const test=require('node:test'),assert=require('node:assert/strict');
for(const engine of ['chromium','webkit']) test(engine+': new learning chats stay in chat; explicit desk views remain session-local',async()=>{
  const {startHarness,playwright,isolatedService}=await import('../tools/study-desk/harness.mjs');
  const service=await isolatedService();
  let harness,browser;
  const bootReads=new Set(['pinkie.learning.current','pinkie.feedback.status']);
  const heldBootReads=new Set();
  let releaseBootReads;
  const bootReadGate=new Promise(resolve=>{releaseBootReads=resolve;});
  // Delay two harmless initial reads until the test reaches its reload boundary.
  // This fixture uses HTTP fetch rather than the real gateway socket. WebKit can
  // surface old-document pending fetch cancellations as CORS pageerrors.
  const handler=async(method,params)=>{
    if(bootReads.delete(method)){
      heldBootReads.add(method);
      await bootReadGate;
    }
    return service.handler(method,params);
  };
  const waitUntil=async(predicate,message)=>{
    const deadline=Date.now()+20000;
    while(!predicate()){
      if(Date.now()>=deadline)assert.fail(message);
      await new Promise(resolve=>setTimeout(resolve,25));
    }
  };
  try{
    harness=await startHarness({vendor:false,handler});
    browser=await playwright()[engine].launch(engine==='chromium'?{headless:true,channel:'chrome'}:{headless:true});
    // The today view mounts the WebGL form stage, whose idle loop redraws every frame unless
    // reduced motion is on. GPU-less CI runners rasterise it in software (~150-200 ms CPU per
    // frame), which starved two parallel Chrome tests until clicks hung for 30 s. This test is
    // about chat entry, not the animation, so it runs with the stage still.
    const page=await browser.newPage({reducedMotion:'reduce'}),errors=[];page.on('pageerror',e=>errors.push(e.message));
    // The app setting overrides the OS media preference, including when the
    // browser context requests reduced motion. Honor the fixture's intent on
    // every document, including the reload.
    await page.addInitScript(()=>localStorage.setItem('pinkie.motion.reduce.v1','1'));
    const pendingRpc=new Set(),rpcFailures=[];
    let lastRpcChange=Date.now();
    const rpcUrl=new URL('/rpc',harness.url).href;
    page.on('request',request=>{
      if(request.url()===rpcUrl){pendingRpc.add(request);lastRpcChange=Date.now();}
    });
    const finishRpc=request=>{
      if(request.url()===rpcUrl){pendingRpc.delete(request);lastRpcChange=Date.now();}
    };
    page.on('requestfinished',finishRpc);
    page.on('requestfailed',request=>{
      if(request.url()===rpcUrl)rpcFailures.push(request.failure()?.errorText);
      finishRpc(request);
    });
    // Observe actual browser request completion, not only server writes. Leave
    // a short idle window for boot callbacks which enqueue follow-up reads.
    const waitForRpcQuiet=()=>waitUntil(()=>!pendingRpc.size&&Date.now()-lastRpcChange>=250,
      'Isolated learning RPCs did not finish before the navigation boundary');
    await page.goto(harness.url);await page.locator('#pinkie-study-desk').waitFor({state:'attached'});
    assert.equal(await page.locator('html').getAttribute('data-pinkie-study-desk'),'chat');
    assert.equal(await page.evaluate(()=>matchMedia('(prefers-reduced-motion: reduce)').matches),true);
    assert.equal(await page.evaluate(()=>document.documentElement.hasAttribute('data-pinkie-reduce-motion')),true);
    const storageKey='pinkie-desk-pages:'+new URL(harness.url).searchParams.get('session');
    await page.evaluate(key=>localStorage.setItem(key,JSON.stringify({panes:[{view:'board'}]})),storageKey);
    await waitUntil(()=>heldBootReads.size===2,'Both instrumented initial boot reads must have reached the real HTTP fixture');
    assert.equal(heldBootReads.size,2);
    assert.ok(pendingRpc.size>=2,'Both delayed initial reads are still pending');
    releaseBootReads();
    // Quiet is only a sample: a poll timer can still fire between it and the reload, and
    // WebKit then reports the cancelled fetch as a CORS pageerror. Park every later fetch of
    // the outgoing document first; the reload installs a fresh window.fetch.
    await page.evaluate(()=>{window.fetch=()=>new Promise(()=>{});});
    await waitForRpcQuiet();
    assert.equal(pendingRpc.size,0,'No old-document fetch remains when reloading');
    await page.reload();await page.locator('#pinkie-study-desk').waitFor({state:'attached'});
    assert.equal(await page.evaluate(()=>matchMedia('(prefers-reduced-motion: reduce)').matches),true);
    assert.equal(await page.evaluate(()=>document.documentElement.hasAttribute('data-pinkie-reduce-motion')),true);
    // Dismissing a menu or opening chat search after reload must not navigate the hidden desk.
    for(const shortcut of ['Escape','Control+k','Meta+k']){
      await page.keyboard.press(shortcut);
      assert.equal(await page.locator('html').getAttribute('data-pinkie-study-desk'),'chat',shortcut+' belongs to chat');
      assert.equal(await page.evaluate(key=>JSON.parse(localStorage.getItem(key)).panes[0].view,storageKey),'board');
    }
    // Let every read initiated by boot or the shortcut handlers reach the
    // fixture before checking the strict no-heavy-RPC allowlist.
    await waitForRpcQuiet();
    // Native chat boot reads these exact common shell/chat services; none mounts a desk view.
    // Do not allow a broad namespace prefix: every unlisted RPC (including lesson, desk,
    // learning and game calls) must still fail this regression.
    const normalChatReads = new Set(['pinkie.shell.config.get', 'thread.events.replay',
      'pinkie.modelSetup.list', 'pinkie.usage.get', 'pinkie.artifacts.list',
      'pinkie.feedback.status', 'pinkie.thread.events', 'pinkie.guard.metreStatus',
      'pinkie.deepThink.status', 'pinkie.work.status', 'pinkie.toolTrace.list',
      'pinkie.session.temp.list', 'sessions.list']);
    // The native learning rail polls only lesson status for the active session and a
    // one-item notebook due-count. No lesson mutation or heavy list fetch is allowed.
    const activeSession = new URL(harness.url).searchParams.get('session');
    const lightLearningRead = ({method, params}) =>
      (method === 'pinkie.learning.current' && params?.sessionKey === activeSession
        && Object.keys(params).length === 1)
      || (method === 'pinkie.learning.notes.list' && params?.sessionKey === 'agent:learning:notes-library'
        && params?.limit === 1 && Object.keys(params).length === 2);
    const unexpected = harness.calls.filter(call => !normalChatReads.has(call.method) && !lightLearningRead(call)
      && !/\.(?:desk\.today|ref\.receipts|state|game\.(?:forms\.list|line|world|awards\.pending))$/.test(call.method)).map(call => call.method);
    assert.deepEqual(unexpected, [], 'Opening a chat does not start a lesson or load heavy desk views');
    await page.getByRole('textbox',{name:'聊天输入'}).fill('还没发出的内容');
    await page.getByRole('button',{name:'舞台',exact:true}).click({modifiers:['Alt']});
    assert.equal(await page.locator('#pinkie-study-desk').getAttribute('data-view'),'stage');
    await page.getByRole('button',{name:'开始练习',exact:true}).click();
    await page.locator('.q-text').waitFor();
    const question=await page.locator('.q-text').innerText();
    if (await page.locator('.opt').count()) await page.locator('.opt').first().click();
    else await page.locator('.blank-answer').fill('1');
    await page.getByRole('button',{name:'很确定',exact:true}).click();
    await page.locator('.confirm-answer').click();
    await page.waitForFunction(()=>/下一题|看看这一组/.test(document.querySelector('.confirm-answer')?.textContent || ''));
    const select=(key,mode)=>page.evaluate(({key,mode})=>{
      history.replaceState({},'', '/chat?session='+encodeURIComponent(key));
      // Mode and URL are one selection transaction. Setting learning while
      // the previous project URL is still active can let a native observer
      // restore the stale project mode before the selection event arrives.
      if(mode)document.documentElement.dataset.laolaoMode=mode;
      dispatchEvent(new CustomEvent('pinkie:session-selected',{detail:{sessionKey:key}}));
    },{key,mode});
    for(let i=0;i<8;i++){
      await select('agent:learning:dashboard:new-'+i);
      assert.equal(await page.locator('#pinkie-study-desk').getAttribute('data-view'),'chat');
      assert.equal(await page.getByRole('textbox',{name:'聊天输入'}).isEnabled(),true);
    }
    await select('agent:learning:study-desk-qa');
    assert.equal(await page.locator('#pinkie-study-desk').getAttribute('data-view'),'chat','Returning to an existing chat never auto-opens its desk');
    await page.getByRole('button',{name:'舞台',exact:true}).click({modifiers:['Alt']});
    assert.equal(await page.locator('#pinkie-study-desk').getAttribute('data-view'),'stage','Manual desk entry remains available');
    assert.equal(await page.locator('.q-text').innerText(),question,'The original exercise survives the chat switch');
    assert.match(await page.locator('.confirm-answer').innerText(),/下一题|看看这一组/);
    await page.evaluate(()=>{dispatchEvent(new CustomEvent('pinkie:session-selected',{detail:{sessionKey:'agent:learning:stale'}}));});
    assert.equal(await page.locator('#pinkie-study-desk').getAttribute('data-view'),'stage','A stale event from another chat cannot close the current desk');
    await select('agent:learning:study-desk-qa');
    assert.equal(await page.locator('#pinkie-study-desk').getAttribute('data-view'),'chat');
    await select('agent:project:entry-fixture');
    assert.equal(await page.locator('#pinkie-study-desk').count(),0,'A stale learning-mode attribute cannot mount the desk for a project chat');
    await page.evaluate(()=>document.documentElement.dataset.laolaoMode='project');
    assert.equal(await page.locator('#pinkie-study-desk').count(),0);
    await select('agent:learning:dashboard:last-new','learning');
    assert.equal(await page.locator('#pinkie-study-desk').getAttribute('data-view'),'chat');
    await page.getByRole('button',{name:'今日',exact:true}).click({modifiers:['Alt']});
    assert.equal(await page.locator('#pinkie-study-desk').getAttribute('data-view'),'today','Manual desk entry continues to work');
    await waitForRpcQuiet();
    assert.deepEqual(rpcFailures,[]);
    assert.deepEqual(errors,[]);
  }finally{releaseBootReads();try{await browser?.close();}finally{try{await harness?.close();}finally{await service.close();}}}
});
