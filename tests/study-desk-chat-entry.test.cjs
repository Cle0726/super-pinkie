const test=require('node:test'),assert=require('node:assert/strict');
for(const engine of ['chromium','webkit']) test(engine+': new learning chats stay in chat; explicit desk views remain session-local',async()=>{
  const {startHarness,playwright,isolatedService}=await import('../tools/study-desk/harness.mjs');
  const service=await isolatedService();
  let harness,browser;
  try{
    harness=await startHarness({vendor:false,handler:service.handler});
    browser=await playwright()[engine].launch(engine==='chromium'?{headless:true,channel:'chrome'}:{headless:true});
    // The today view mounts the WebGL form stage, whose idle loop redraws every frame unless
    // reduced motion is on. GPU-less CI runners rasterise it in software (~150-200 ms CPU per
    // frame), which starved two parallel Chrome tests until clicks hung for 30 s. This test is
    // about chat entry, not the animation, so it runs with the stage still.
    const page=await browser.newPage({reducedMotion:'reduce'}),errors=[];page.on('pageerror',e=>errors.push(e.message));
    await page.goto(harness.url);await page.locator('#pinkie-study-desk').waitFor({state:'attached'});
    assert.equal(await page.locator('html').getAttribute('data-pinkie-study-desk'),'chat');
    const storageKey='pinkie-desk-pages:'+new URL(harness.url).searchParams.get('session');
    await page.evaluate(key=>localStorage.setItem(key,JSON.stringify({panes:[{view:'board'}]})),storageKey);
    await page.reload();await page.locator('#pinkie-study-desk').waitFor({state:'attached'});
    // Dismissing a menu or opening chat search after reload must not navigate the hidden desk.
    for(const shortcut of ['Escape','Control+k','Meta+k']){
      await page.keyboard.press(shortcut);
      assert.equal(await page.locator('html').getAttribute('data-pinkie-study-desk'),'chat',shortcut+' belongs to chat');
      assert.equal(await page.evaluate(key=>JSON.parse(localStorage.getItem(key)).panes[0].view,storageKey),'board');
    }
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
    const select=key=>page.evaluate(key=>{history.replaceState({},'', '/chat?session='+encodeURIComponent(key));dispatchEvent(new CustomEvent('pinkie:session-selected',{detail:{sessionKey:key}}));},key);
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
    await page.evaluate(()=>document.documentElement.dataset.laolaoMode='learning');await select('agent:learning:dashboard:last-new');
    assert.equal(await page.locator('#pinkie-study-desk').getAttribute('data-view'),'chat');
    await page.getByRole('button',{name:'今日',exact:true}).click({modifiers:['Alt']});
    assert.equal(await page.locator('#pinkie-study-desk').getAttribute('data-view'),'today','Manual desk entry continues to work');
    assert.deepEqual(errors,[]);
  }finally{try{await browser?.close();}finally{try{await harness?.close();}finally{await service.close();}}}
});
