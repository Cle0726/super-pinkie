const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const read=name=>fs.readFileSync(path.join(__dirname,'..',name),'utf8');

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

const sentinel='The agent run failed before producing a reply.';
const failureNotice='这次模型调用失败，碧琪暂时没能完成回复。';
const phraseHelper=()=>import('./helpers/native-phrases-real.mjs');

function textFixture(value,{role='assistant',kind='reply',quoted=false,sentinel:stored=true}={}){
  const leaf=kind==='name'?'<span class="chat-sender-name"></span>':kind==='tool'?'<pre class="chat-tool-card__detail"></pre>':quoted?'<div class="chat-text"><blockquote></blockquote></div>':'<div class="chat-text"></div>';
  return {value,html:`<div class="chat-group ${role}"><div class="chat-bubble" ${stored?'data-message-text="'+sentinel+'"':''}>${leaf}</div></div>`};
}
test('reserved runtime failure gets a Chinese system label without changing stored text',async()=>{
  const {translateCases}=await phraseHelper();
  const [f]=await translateCases([textFixture(sentinel)]);
  assert.equal(f.text,failureNotice);
  assert.equal(f.bubbleAttrs['data-pinkie-runtime-error'],'true');
  assert.equal(f.bubbleAttrs['data-message-text'],sentinel);
});
test('a recovered runtime failure card is hidden after a later real assistant reply',async()=>{
  const {withNativePhrases}=await phraseHelper();
  const result=await withNativePhrases(page=>page.evaluate(()=>{
    const api=window.Pinkie.phrases,host=document.createElement('section');host.className='native-phrases-recovery-fixture';
    const group=value=>{const g=document.createElement('div');g.className='chat-group assistant';const b=document.createElement('div');b.className='chat-bubble';b.setAttribute('data-message-text',value);const t=document.createElement('div');t.className='chat-text';t.textContent=value;b.append(t);g.append(b);host.append(g);api.localizeAddedSubtree(g);return [g,b];};
    document.querySelector('openclaw-chat-pane .chat-thread-inner').append(host);
    const [g,b]=group('The agent run failed before producing a reply.');
    try{api.syncFailureCards();const before={hidden:b.hidden,marker:b.getAttribute('data-pinkie-runtime-error')};
      group('合成完成');api.syncFailureCards();
      return {before,hidden:b.hidden,display:getComputedStyle(b).display,recovered:b.getAttribute('data-pinkie-recovered-error'),groupUnhidden:!g.hasAttribute('data-pinkie-recovered-error-group')};
    }finally{host.remove();}
  }));
  assert.deepEqual(result,{before:{hidden:false,marker:'true'},hidden:true,display:'none',recovered:'true',groupUnhidden:true});
});
test('UI localization leaves user messages, quotes, technical prose and tool output untouched',async()=>{
  const {translateCases}=await phraseHelper();
  const cases=[
    [sentinel,{role:'user'}],[sentinel,{quoted:true}],[sentinel,{sentinel:false}],
    ['我将检查 tesseract 和 Vision，识别图片文字。',{}],['助手',{}],['Loading…',{kind:'tool'}],
  ];
  const results=await translateCases([...cases.map(([value,opts])=>textFixture(value,opts)),textFixture('助手',{kind:'name'}),textFixture('助手',{kind:'name',role:'user'})]);
  assert.deepEqual(results.map(row=>row.text),[...cases.map(([value])=>value),'碧琪','助手']);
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
  const {withNativePhrases}=await phraseHelper();
  const actual=await withNativePhrases(page=>page.evaluate(()=>{
    const api=window.Pinkie.phrases;
    const host=document.createElement('div');host.className='chat-group tool chat-group--activity';
    const summary=document.createElement('button');summary.className='chat-tool-msg-summary';
    const name=document.createElement('span');name.className='chat-tool-msg-summary__label';
    const detail=document.createElement('span');detail.className='chat-tool-msg-summary__names';
    const marker=document.createComment('Lit binding'),nameNode=document.createTextNode('exec'),detailNode=document.createTextNode('git status --short /fixture/a.txt');
    name.append(marker,nameNode);detail.append(detailNode);summary.append(name,detail);host.append(summary);
    api.localizeAddedSubtree(host);api.localizeAddedSubtree(host);
    return {label:nameNode.nodeValue,detail:detailNode.nodeValue,identity:name.firstChild===marker&&name.lastChild===nameNode&&detail.firstChild===detailNode};
  }));
  assert.deepEqual(actual,{label:'执行命令',detail:'git status --short /fixture/a.txt',identity:true});
});
require('node:test').after(async()=>{await (await phraseHelper()).closePhrases()});
