import assert from 'node:assert/strict';
import {readFileSync, mkdtempSync, rmSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {launchRealBrowser} from './visual/lib/real-harness.mjs';
import {ModeArchitecture} from '../services/mode-architecture/index.mjs';
import {createWebGptTool, WebGptRunner} from '../services/mode-architecture/web-gpt.mjs';

test('全部模式知道白板能力边界和四个网页入口，按会话调用网页工具', async t => {
  const workspaceDir = mkdtempSync(path.join(os.tmpdir(),'pinkie-web-'));
  t.after(() => rmSync(workspaceDir,{recursive:true,force:true}));
  for (const agentId of ['main','learning','project','thinking','unrestricted','metre']) {
    const ctx = {agentId,sessionKey:'agent:'+agentId+':fixture',workspaceDir};
    const prompt = new ModeArchitecture().prompt({prompt:'开始'},ctx).appendSystemContext;
    assert.match(prompt,/各工具用pinkieStatus/);
    assert.match(prompt,/pinkie_whiteboard.*draw.*mindmap/);
    assert.match(prompt,/web_gpt.*chatgpt\|gemini\|doubao\|deepseek/);
    const runner = {askProvider: async args => ({reply:args.sessionKey + args.provider})};
    const tool = createWebGptTool(ctx,{runner});
    for (const provider of ['gemini','doubao','deepseek']) {
      const answer = await tool.execute('id',{action:'ask',provider,question:'问题'});
      assert.equal(answer.details.reply,ctx.sessionKey+provider);
    }
  }
});

test('agent waits for its own stable answer, rejects a mismatched turn and never resends', async () => {
  const home = 'https://gemini.google.com/u/0/app';
  let sent = 0, wrong = false, pending = false;
  const runner = new WebGptRunner({pollMs:0,request:async (action,req) => {
    assert.equal(action,'web_collab');
    if (req.operation === 'open') pending = false;
    if (req.operation === 'send') { sent++; pending = true; }
    return {ok:true,result:pending
      ? {sent:true,url:home+'/a',users:1,answers:1,question:wrong?'别人':'问题',reply:'结果'}
      : {ready:true,url:home,users:0,answers:0,tiles:0}};
  }});
  const ask = () => runner.askProvider({provider:'gemini',sessionKey:'agent:main:test',
    signal:AbortSignal.timeout(5000),question:'问题',files:[]});
  assert.equal((await ask()).reply,'结果');
  wrong = true;
  await assert.rejects(ask(),/其他提问/);
  assert.equal(sent,2);
});

test('native page adapter reads new ChatGPT markup, returns media and refuses stale drafts and foreign origins', async t => {
  const swift = readFileSync(new URL('../desktop/macos/pinkie/Sources/BrowserDesk.swift',import.meta.url),'utf8');
  const adapter = swift.split('private static let webPageAdapter = #"""')[1].split('"""#')[0].trim();
  const browser = await launchRealBrowser();
  t.after(()=>browser.close());
  const page = await browser.newPage();
  await page.route('**/*',route=>route.fulfill({contentType:'text/html',body:
    '<div data-user-message-bubble>question</div><div data-chatgpt-assistant-response><div data-dil-response>reply</div></div>'+
    '<form><div class="ProseMirror" aria-label="ChatGPT" contenteditable="true">draft</div><input type=file multiple accept="image/*,video/mp4"><button aria-label="Send">send</button></form>'}));
  const url = 'https://chatgpt.com/c/test';
  await page.goto(url);
  await page.evaluate(async () => {
    const img = document.createElement('img');
    img.src = document.createElement('canvas').toDataURL();
    document.querySelector('[data-chatgpt-assistant-response]').append(img);
    await img.decode();
  });
  const run = (operation,extra={}) => page.evaluate('('+adapter+')('+JSON.stringify({
    provider:'chatgpt',operation,url,users:1,answers:1,question:'question',text:'hello',...extra})+')');
  const state = await run('snapshot');
  assert.equal(state.reply,'reply');
  assert.equal(state.videoInput,true);
  assert.deepEqual(state.media,['IMG']);
  assert.match(await run('media',{index:0}),/^data:image\/png;base64,/);
  assert.match((await run('fill')).error,/草稿/);
  assert.match((await run('send',{users:0})).error,/状态/);
  await page.goto('https://example.test/');
  assert.match((await run('snapshot')).error,/离开对话/);
});

test('Mac composer routes a single turn with media, preserves new drafts and cancels on session switch', async t => {
  const browser = await launchRealBrowser();
  t.after(()=>browser.close());
  const page = await browser.newPage();
  await page.route('**/*',route=>route.fulfill({contentType:'text/html',body:
    '<openclaw-chat-pane><div class="agent-chat__input"><div class="agent-chat__composer-combobox"><textarea></textarea></div>'+
    '<input class="agent-chat__file-input" type=file accept="image/*"><div class="agent-chat__composer-actions"></div></div></openclaw-chat-pane>'}));
  await page.goto('http://collab.test/?session=agent:metre:fixture');
  await page.evaluate(() => {
    const timeout = window.setTimeout;
    window.setTimeout = (fn,ms,...args)=>timeout(fn,ms<=1000?1:ms,...args);
    const pane = document.querySelector('openclaw-chat-pane');
    pane.state = {sessionKey:'agent:metre:fixture',chatAttachments:[{id:'test',mimeType:'image/png',dataUrl:document.createElement('canvas').toDataURL()}]};
    window.calls = [];
    window.Pinkie = {domWatch:{poll(){}}};
    window.__laolaoSidebar = {gwRequest:async(method,args)=>{if(method==='chat.inject') window.calls.push(args); return {ok:true};}};
    let state;
    window.webkit = {messageHandlers:{laolaoBrowserWorkspace:{postMessage(req){
      const {operation,url,requestId} = req;
      if (operation==='open') state = {url,ready:true,users:0,answers:0,tiles:0};
      if (operation==='upload') state.tiles = req.files.length;
      if (operation==='send') {
        window.calls.push(req);
        if(window.switchSession) history.replaceState({},'','/?session=agent:main:other');
        state = {url:state.url+'/id',sent:true,users:1,answers:1,question:req.text,reply:'OK MEDIA:/private',media:['IMG']};
      }
      const result = operation==='media'?{path:'/Downloads/ok.png'}:state;
      queueMicrotask(()=>window.__laolaoBrowserControlResult({requestId,ok:true,result}));
    }}}};
  });
  for (const name of ['composer-tray','web-collab','web-gpt-collab']) {
    await page.addScriptTag({path:'ui/injections/laolao-'+name+'.js'});
  }
  await page.locator('.pinkie-tray-btn').click({timeout:3000});
  await page.locator('.pinkie-tray__row[data-key=webgemini] .pinkie-tray__item').click({timeout:3000});
  assert.match(await page.locator('input').getAttribute('accept'),/video\/mp4/);
  const result = await page.evaluate(()=>Promise.all(['问题','重复'].map(q=>window.__laolaoWebGptPrepareNextTurn(q))));
  assert.deepEqual(result,['web-direct','blocked']);
  const calls = await page.evaluate(()=>window.calls);
  assert.equal(calls.length,2);
  assert.equal(calls[0].provider,'gemini');
  assert.equal(calls[0].minTiles,1);
  assert.equal(calls[1].sessionKey,'agent:metre:fixture');
  assert.match(calls[1].message,/MEDIA：\/private\nMEDIA:\/Downloads\/ok.png/);
  assert.equal(await page.evaluate(()=>document.querySelector('openclaw-chat-pane').state.chatAttachments.length),0);
  assert.equal(await page.evaluate(()=>{
    document.querySelector('[data-web-provider=doubao]').click();
    window.switchSession = true;
    return window.__laolaoWebGptPrepareNextTurn('问题');
  }),'cancelled');
  assert.equal(await page.evaluate(()=>window.calls.length),3);
});

test('agent video uses the site picker capability and labels silent contact sheets', async t => {
  const workspaceDir = mkdtempSync(path.join(os.tmpdir(),'pinkie-media-'));
  t.after(()=>rmSync(workspaceDir,{recursive:true,force:true}));
  const {writeFileSync} = await import('node:fs');
  writeFileSync(path.join(workspaceDir,'clip.mp4'),'mock');
  for (const [provider,videoInput] of [['chatgpt',true],['gemini',true],['doubao',false],['deepseek',false]]) {
    let state, upload;
    const runner = new WebGptRunner({pollMs:0,request:async (_,req)=>{
      if (req.operation === 'open') state = {url:req.url,ready:true,users:0,answers:0,tiles:0,videoInput};
      if (req.operation === 'upload') { upload = req; state.tiles = 1; }
      if (req.operation === 'send') state = {...state,sent:true,question:req.text,users:1,answers:1,reply:'结果'};
      return {ok:true,result:state};
    }});
    const tool = createWebGptTool({sessionKey:'agent:learning:test',workspaceDir},{runner});
    const {details} = await tool.execute('id',{provider,action:'ask',files:['clip.mp4'],question:'前后颜色'});
    assert.equal(details.reply,'结果');
    assert.equal(upload.sample,!videoInput);
    assert.equal(upload.text.includes('不含音频'),!videoInput);
    assert.equal(details.video,videoInput ? undefined : '九帧拼图，不含声音');
    assert.deepEqual(upload.refs,[path.join(workspaceDir,'clip.mp4')]);
  }
});

test('model discovery is read-only, settings are verified before media generation, and text is never a saved video', async () => {
  const calls = [];
  let state, mode = 'video';
  const runner = new WebGptRunner({pollMs:0,request:async (action,req)=>{
    assert.equal(action,'web_collab');
    calls.push(req);
    if (req.operation==='open') state = {url:req.url,ready:true,users:0,answers:0,tiles:0};
    if (req.operation==='preferences') return {ok:true,result:{
      models:['Neon'],levels:['low','high'],webModel:'Neon',thinking:'high'}};
    if (req.operation==='output') state.output = req.output;
    if (req.operation==='send') state = {...state,sent:true,question:req.text,users:1,answers:1,
      reply:'done',media:mode==='video'?['VIDEO']:[]};
    if (req.operation==='media') return {ok:true,result:{path:'/Downloads/result.mp4'}};
    return {ok:true,result:state};
  }});
  const tool = createWebGptTool({sessionKey:'agent:project:media'},{runner});
  const options = await tool.execute('read',{provider:'gemini',action:'options'});
  assert.deepEqual(options.details.models,['Neon']);
  assert.deepEqual(calls.map(c=>c.operation),['open','snapshot','preferences']);
  const ask = web_model => tool.execute('ask',{action:'ask',provider:'gemini',web_model,
    thinking:'high',output:'video',question:'小球弹跳'});
  assert.equal((await ask('locked')).isError,true);
  assert.equal(calls.some(c=>c.operation==='send'),false);
  const result = (await ask('Neon')).details;
  assert.equal(result.generatedFileSaved,true);
  assert.equal(result.show,'MEDIA:/Downloads/result.mp4');
  assert.equal(result.selection.thinking,'high');
  assert.equal(calls.filter(c=>c.operation==='send').length,1);
  assert.equal(calls.find(c=>c.operation==='output').output,'video');
  mode = 'text';
  const text = (await ask('Neon')).details;
  assert.equal(text.generatedFileSaved,false);
  assert.match(text.warning,/没有取回/);
});

test('GPT sibling galleries and generated file buttons belong to the latest turn only', async t => {
  const swift = readFileSync(new URL('../desktop/macos/pinkie/Sources/BrowserDesk.swift',import.meta.url),'utf8');
  const adapter = swift.split('private static let webPageAdapter = #"""')[1].split('"""#')[0].trim();
  const browser = await launchRealBrowser();
  t.after(()=>browser.close());
  const page = await browser.newPage();
  await page.route('**/*',route=>route.fulfill({contentType:'text/html',body:
    '<div data-testid=generated-image-gallery><img></div><div data-user-message-bubble>request</div>'+
    '<div data-testid=generated-image-gallery><img></div>'+
    '<div data-chatgpt-assistant-response><button aria-label="Download ball.mp4">download</button></div>'}));
  const url = 'https://chatgpt.com/c/generated';
  await page.goto(url);
  await page.evaluate(async ()=>{
    await Promise.all([...document.images].map(img=>{
      img.src=document.createElement('canvas').toDataURL();
      return img.decode();
    }));
    window.originalCreate = URL.createObjectURL;
    document.querySelector('button').onclick=()=>{
      const a=document.createElement('a');
      a.href=URL.createObjectURL(new Blob(['fixture'],{type:'video/mp4'}));
      a.download='ball.mp4';
      document.body.append(a);
      a.click();
      URL.revokeObjectURL(a.href);
      a.remove();
    };
  });
  const run = operation => page.evaluate('('+adapter+')('+JSON.stringify({
    provider:'chatgpt',operation,url,users:1,answers:1,question:'request',index:1})+')');
  assert.deepEqual((await run('snapshot')).media,['IMG','VIDEO']);
  assert.equal(await run('media'),'data:video/mp4;base64,Zml4dHVyZQ==');
  assert.equal(await page.evaluate(()=>URL.createObjectURL===window.originalCreate),true);
});
