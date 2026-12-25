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

// Real native mutation projection over a transcript. Preserve data-message-text
// separately from Lit-rendered text; legacy resume transport tests below are
// still exercised unchanged, including their manual and negative cases.
async function transcript(groups){
  return phrasePage.evaluateHandle(groups=>{
    const root=document.createElement('div');root.className='chat-thread-inner';
    root.__appendGroup=({role,bubbles})=>{
      const group=document.createElement('div');group.className='chat-group '+role;
      const messages=document.createElement('div');messages.className='chat-group-messages';
      for(const raw of bubbles){
        const bubble=document.createElement('div');bubble.className='chat-bubble';bubble.setAttribute('data-message-text',raw);
        const text=document.createElement('div');text.className='chat-text';text.append(document.createComment('lit-start'),document.createTextNode(raw),document.createComment('lit-end'));
        bubble.append(text);messages.append(bubble);
      }
      group.append(messages);root.append(group);
    };
    for(const group of groups)root.__appendGroup(group);
    root.__events=[];root.__listen=event=>root.__events.push(event.type);
    for(const event of ['pinkie:run-failed','pinkie:run-recovered'])window.addEventListener(event,root.__listen);
    const owner=document.querySelector('[data-pinkie-localized-watch="1"]');
    if(!owner)throw Error('native localization observer did not install');
    owner.prepend(root);
    if(document.querySelector('.chat-thread-inner, .chat-thread, .agent-chat')!==root)throw Error('fixture is not the active native chat scope');
    window.Pinkie.phrases.localizeAddedSubtree(root);
    return root;
  },groups);
}
async function closeTranscript(root){
  await root.evaluate(root=>{
    for(const event of ['pinkie:run-failed','pinkie:run-recovered'])window.removeEventListener(event,root.__listen);
    root.remove();
  });
  await root.dispose();
}

test('an upstream failure restores the real composer without fabricating an input box',async()=>{
  const resume=read('ui/injections/laolao-resume.js');
  assert.match(resume,/clearWatchdogStatus/);
  assert.match(resume,/addEventListener\("pinkie:run-failed"/);
  assert.doesNotMatch(resume,/onRunFailure[\s\S]{0,500}clearVisualBusyState\(\)/);
  assert.match(resume,/sessions\.list/);
  assert.match(resume,/agent-chat__composer-combobox textarea/);
  assert.doesNotMatch(resume,/createElement\(["'](?:textarea|input)["']\)/);
  for(const raw of [
    'The agent run failed before producing a reply.',
    'Agent failed before reply: EmbeddedAttemptSessionTakeoverError: session file changed while embedded prompt lock was released: fixture',
  ]){
    const root=await transcript([{role:'assistant',bubbles:[raw]}]);
    try{
      await phrasePage.waitForFunction(root=>root.__events.includes('pinkie:run-failed'),root,{timeout:5000});
      assert.equal(await root.evaluate(root=>root.querySelector('.chat-bubble').getAttribute('data-message-text')),raw);
      // Internal control turns and other errors do not count as a successful
      // terminal assistant reply; repeated mutation does not notify twice.
      await root.evaluate(root=>root.__appendGroup({role:'user',bubbles:['继续']}));
      await root.evaluate(root=>root.__appendGroup({role:'assistant',bubbles:[]}));
      await phrasePage.waitForTimeout(600);
      assert.deepEqual(await root.evaluate(root=>root.__events),['pinkie:run-failed']);
      await root.evaluate(root=>root.__appendGroup({role:'assistant',bubbles:['已完成检查']}));
      await phrasePage.waitForFunction(root=>root.__events.includes('pinkie:run-recovered'),root,{timeout:5000});
      assert.deepEqual(await root.evaluate(root=>root.__events),['pinkie:run-failed','pinkie:run-recovered']);
      assert.equal(await root.evaluate(root=>root.querySelector('.chat-bubble').hidden),true);
    }finally{await closeTranscript(root);}
  }
});

test('internal watchdog, tier controller and gateway-restart turns stay in the transcript but are hidden from the chat UI',async()=>{
  const controls=['\u2063','[pinkie-watchdog] fixture','[pinkie-tier-control] fixture','[System] Your previous turn was interrupted by a gateway restart while OpenClaw was waiting on tool/model work. Continue from the existing transcript and finish the interrupted response.','[chat.history omitted: message too large]'];
  const keep='ACTIVE_UNRESTRICTED_RULESET_LOADED';
  const root=await transcript([{role:'user',bubbles:controls},{role:'user',bubbles:[controls[0],keep]}]);
  try{
    // Even a competing timeline rule cannot expose internal turns.
    await root.evaluate(root=>{
      const style=document.createElement('style');style.textContent='.chat-thread-inner .chat-group,.chat-thread-inner .chat-bubble {display:block !important}';root.append(style);
    });
    await phrasePage.waitForFunction(root=>root.querySelector('.chat-group').dataset.pinkieInternalOnly==='true',root,{timeout:5000});
    const state=await root.evaluate(root=>{
      const groups=[...root.querySelectorAll('.chat-group')];
      return groups.map(group=>({hidden:group.hidden,priority:group.style.getPropertyPriority('display'),display:getComputedStyle(group).display,bubbles:[...group.querySelectorAll('.chat-bubble')].map(bubble=>({raw:bubble.getAttribute('data-message-text'),text:bubble.querySelector('.chat-text').textContent,hidden:bubble.hidden,priority:bubble.style.getPropertyPriority('display'),display:getComputedStyle(bubble).display}))}));
    });
    assert.deepEqual(state[0],{hidden:true,priority:'important',display:'none',bubbles:controls.map(raw=>({raw,text:raw,hidden:true,priority:'important',display:'none'}))});
    assert.equal(state[1].hidden,false);assert.equal(state[1].priority,'');
    assert.deepEqual(state[1].bubbles,[{raw:controls[0],text:controls[0],hidden:true,priority:'important',display:'none'},{raw:keep,text:keep,hidden:false,priority:'',display:'block'}]);
    // Reused timeline group gets a real message: marker and inline priority
    // must both clear without leaving the row hidden.
    await root.evaluate(root=>{
      const first=root.querySelector('.chat-bubble');
      first.setAttribute('data-message-text','用户真实消息');
      first.querySelector('.chat-text').childNodes[1].nodeValue='用户真实消息';
    });
    await phrasePage.waitForFunction(root=>!root.querySelector('.chat-group').hidden,root,{timeout:5000});
    assert.deepEqual(await root.evaluate(root=>{
      const first=root.querySelector('.chat-group'),bubble=first.querySelector('.chat-bubble');
      return [first.hidden,first.style.getPropertyPriority('display'),first.hasAttribute('data-pinkie-internal-only'),bubble.hidden,bubble.style.getPropertyPriority('display'),bubble.hasAttribute('data-pinkie-internal-recovery')];
    }),[false,'',false,false,'',false]);
  }finally{await closeTranscript(root);}
});
