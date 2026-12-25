const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const read=name=>fs.readFileSync(path.join(__dirname,'..',name),'utf8');

let phraseBrowser,phrasePage;
before(async()=>{
  const {launchRealBrowser}=await import('./visual/lib/real-harness.mjs');
  const {openNativePhrases}=await import('./helpers/native-phrases.mjs');
  phraseBrowser=await launchRealBrowser(process.env.PINKIE_IMAGE_UI_ENGINE||'chromium');
  phrasePage=await openNativePhrases(phraseBrowser);
});
after(async()=>{await phrasePage?.close();await phraseBrowser?.close();});

test('native streaming display/v3→v4 migration preserved for all five modes, explicit off stays off', {timeout:180000}, async()=>{
  const {withNativeProgress}=await import('./helpers/native-progress-check.mjs');
  await withNativeProgress(async({page,pageErrors})=>{
    const r=await page.evaluate(()=>{
      const e=window.Pinkie.enginesSync.publicProgress;
      const initial={chatShowThinking:false,chatShowToolCalls:false,chatPersistCommentary:false,chatAutoScroll:'near-bottom',model:'user-model',contextTokens:987654};
      const messages=[{role:'assistant',content:'我将检查系统中可用的 OCR 工具。'}];
      const result=e.migratePublicProgressSettings(initial,null);
      const later=e.migratePublicProgressSettings({...result.settings,chatShowThinking:false,chatShowToolCalls:false},'1');
      const aliases=['main','project','thinking','learning','unrestricted'].map(mode=>[e.isPublicProgressSession('agent:'+mode+':test'),e.isDefaultAssistantName(mode),e.isDefaultAssistantName('助手')]);
      return {result,later,aliases,alias:e.PUBLIC_PROGRESS_ASSISTANT_ALIAS,messages,initial,marker:e.PUBLIC_PROGRESS_STORAGE_KEY};
    });
    assert.deepEqual(r.aliases,Array(5).fill([true,true,true]));
    assert.equal(r.alias,'碧琪');
    assert.equal(r.result.settings.chatShowThinking,true);assert.equal(r.result.settings.chatShowToolCalls,true);assert.equal(r.result.settings.chatPersistCommentary,true);
    assert.equal(r.result.settings.contextTokens,987654);assert.equal(r.result.settings.model,'user-model');assert.equal(r.result.settings.chatAutoScroll,'near-bottom');
    assert.equal(r.initial.chatShowThinking,false);
    assert.equal(r.messages[0].content,'我将检查系统中可用的 OCR 工具。');
    assert.equal(r.later.settings.chatShowThinking,false);assert.equal(r.later.settings.chatShowToolCalls,false);
    assert.equal(r.marker,'laolao:public-progress:v4');
    await page.waitForFunction(()=>localStorage.getItem('laolao:public-progress:v4')==='1');
    const flags=()=>page.evaluate(()=>{const p=document.querySelector('openclaw-chat-pane');return [p.state.settings.chatShowThinking,p.state.settings.chatShowToolCalls,p.state.settings.chatPersistCommentary];});
    assert.deepEqual(await flags(),[true,true,true]);
    await page.evaluate(()=>{const p=document.querySelector('openclaw-chat-pane');p.state.applySettings({...p.state.settings,chatShowThinking:false,chatShowToolCalls:false});});
    await page.waitForTimeout(2200);
    assert.deepEqual(await flags(),[false,false,true]);
    assert.deepEqual(pageErrors,[]);
  });
});

test('work stream presentation enables thinking by default while keeping duplicate native boxes hidden',()=>{
  const cardCss=read('ui/injections/laolao-process-card.css');
  const css=read('ui/injections/laolao-theme.css');
  assert.match(cardCss,/\.chat-group \.chat-thinking\s*\{\s*display:\s*none !important;\s*\}/);
  assert.match(css,/\.chat-bubble\.streaming/);
  assert.match(css,/\.chat-activity-group/);
  assert.match(css,/\.chat-tool-msg-collapse/);
  assert.match(css,/\.chat-tool-card__preview\[data-kind="image"\]/);
  // The same three viewer trigger selectors are exercised by real clicks in
  // tool-images-e2e.test.mjs against the compiled native bundle.
});

async function textFixture(value,{role='assistant',kind='reply',quoted=false,sentinel=true}={}){
  return phrasePage.evaluate(({value,role,kind,quoted,sentinel})=>{
    const raw='The agent run failed before producing a reply.';
    const group=document.createElement('div');group.className='chat-group '+role;
    const bubble=document.createElement('div');bubble.className='chat-bubble';
    if(sentinel)bubble.setAttribute('data-message-text',raw);
    const parent=document.createElement(kind==='tool'?'pre':quoted?'blockquote':'span');
    parent.className=kind==='name'?'chat-sender-name':kind==='reply'?'chat-text':'chat-tool-card__detail';
    const start=document.createComment('lit-start'),node=document.createTextNode(value),end=document.createComment('lit-end');
    parent.append(start,node,end);bubble.append(parent);group.append(bubble);
    document.body.append(group);
    try {
      window.Pinkie.phrases.localizeAddedSubtree(group);
      const first=node.nodeValue;
      window.Pinkie.phrases.localizeAddedSubtree(group);
      if(start.nextSibling!==node||node.nextSibling!==end||node.parentNode!==parent)throw Error('Lit markers replaced');
      return {first,text:node.nodeValue,runtimeError:bubble.getAttribute('data-pinkie-runtime-error'),stored:bubble.getAttribute('data-message-text')};
    }finally{group.remove();}
  },{value,role,kind,quoted,sentinel});
}
test('reserved runtime failure gets a Chinese system label without changing stored text',async()=>{
  const raw='The agent run failed before producing a reply.';
  const f=await textFixture(raw);
  assert.equal(f.first,'这次模型调用失败，碧琪暂时没能完成回复。');
  assert.equal(f.runtimeError,'true');assert.equal(f.stored,raw);
  assert.equal(f.text,'这次模型调用失败，碧琪暂时没能完成回复。');
});
test('a recovered runtime failure card is hidden after a later real assistant reply',async()=>{
  const root=await phrasePage.evaluateHandle(()=>{
    const root=document.createElement('div');root.className='chat-thread-inner';
    const make=(raw)=>{
      const group=document.createElement('div');group.className='chat-group assistant';
      const messages=document.createElement('div');messages.className='chat-group-messages';
      const bubble=document.createElement('div');bubble.className='chat-bubble';bubble.setAttribute('data-message-text',raw);
      const text=document.createElement('div');text.className='chat-text';text.textContent=raw;
      bubble.append(text);messages.append(bubble);group.append(messages);return group;
    };
    root.append(make('The agent run failed before producing a reply.'));
    const owner=document.querySelector('[data-pinkie-localized-watch="1"]');
    if(!owner)throw Error('native localization observer did not install');
    owner.prepend(root);
    if(document.querySelector('.chat-thread-inner, .chat-thread, .agent-chat')!==root)throw Error('fixture is not the active native chat scope');
    window.Pinkie.phrases.localizeAddedSubtree(root);
    root.__appendReply=()=>root.append(make('已完成检查'));
    return root;
  });
  try {
    await phrasePage.evaluate(root=>window.Pinkie.phrases.syncFailureCards(),root);
    assert.equal(await root.evaluate(root=>root.querySelector('.chat-bubble').hidden),false);
    await root.evaluate(root=>root.__appendReply());
    await phrasePage.waitForFunction(root=>root.querySelector('.chat-bubble').dataset.pinkieRecoveredError==='true',root,{timeout:5000});
    assert.deepEqual(await root.evaluate(root=>{
      const first=root.querySelector('.chat-group'),bubble=first.querySelector('.chat-bubble');
      return [bubble.hidden,bubble.style.getPropertyPriority('display'),getComputedStyle(bubble).display,first.hidden,first.hasAttribute('data-pinkie-recovered-error-group'),root.lastChild.querySelector('.chat-bubble').hidden];
    }),[true,'important','none',false,false,false]);
  }finally{await root.evaluate(root=>root.remove());await root.dispose();}
});
test('UI localization leaves user messages, quotes, technical prose and tool output untouched',async()=>{
  for(const [value,options] of [
    ['The agent run failed before producing a reply.',{role:'user'}],
    ['The agent run failed before producing a reply.',{quoted:true}],
    ['The agent run failed before producing a reply.',{sentinel:false}],
    ['我将检查 tesseract 和 Vision，识别图片文字。',{}],
    ['助手',{}],['Loading…',{kind:'tool'}],
  ])assert.equal((await textFixture(value,options)).text,value);
  assert.equal((await textFixture('助手',{kind:'name'})).text,'碧琪');
  assert.equal((await textFixture('助手',{kind:'name',role:'user'})).text,'助手');
});

test('room stream closes on switch, rejects old epochs and old HTTP snapshots',()=>{
  const src=read('ui/party/party.js');
  assert.match(src,/state\.live\?\.close\(\)/);
  assert.match(src,/state\.room\?\.id!==roomId\|\|state\.epoch!==epoch\|\|state\.live!==source/);
  assert.match(src,/liveVersion!==state\.liveVersion/);
  assert.match(src,/new EventSource\(`/);
  assert.doesNotMatch(src,/replaceChildren\(\.\.\.ordered\.map\(messageNode\)\)/);
  assert.match(src,/row\._message\|\|message/);
  assert.match(src,/if\(pinned\)timeline\.scrollTop/);
});

test('OpenClaw tap drops reasoning and carries actual assistant/tool events',async()=>{
  const {publicEvent}=await import('../services/party/openclaw-live.mjs');
  assert.equal(publicEvent({stream:'reasoning',data:{text:'private'}}),null);
  assert.equal(publicEvent({stream:'assistant',data:{text:'已完成检查'}}).data.text,'已完成检查');
  assert.equal(publicEvent({stream:'tool',data:{name:'read',toolCallId:'t',phase:'start'}}).data.name,'read');
});

test('tool labels retain actual paths and commands instead of fabricated progress',async()=>{
  const {localizeSamples}=await import('./helpers/native-phrases.mjs');
  const label=[['div','chat-group tool'],['button','chat-tool-msg-summary'],['span','chat-tool-msg-summary__label']];
  const detail=[['div','chat-group tool'],['div','chat-tool-card__detail']];
  const names=[{value:'read',chain:label},{value:'exec',chain:label},{value:'读取文件',chain:label},{value:'执行命令',chain:label},{value:'/tmp/example.txt',chain:detail},{value:'ls -la /tmp/example',chain:detail}];
  assert.deepEqual(await localizeSamples(phrasePage,names),['读取文件','执行命令','读取文件','执行命令','/tmp/example.txt','ls -la /tmp/example']);
});
