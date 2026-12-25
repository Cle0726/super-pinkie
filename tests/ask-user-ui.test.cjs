const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = (name) => fs.readFileSync(path.join(root, name), 'utf8');
const nativeCss = async () => (await import('../tools/study-desk/control-assets.mjs')).controlStyles('.laolao-ask__other-input::placeholder');
const sidebar = read('ui/injections/laolao-sidebar.js');
const fragment = read('ui/injections/laolao-head.fragment.html');
const windows = read('installer/windows/apply-theme.ps1');
const STICKERS = ['thinking', 'working', 'writing', 'done', 'oops', 'asking'];

const record={id:'retirement-ask',question:'下一步？',options:[{label:'甲'},{label:'乙'}]};
test('the socket shim broadcasts live gateway events read-only', () => {
  assert.match(sidebar, /msg\?\.type === 'event' && msg\.event[\s\S]*?pinkie:gateway-event/);
  assert.match(sidebar, /sameOrigin/);
});
test('the native ask card parses own live results and answers through the real composer without losing the draft', {timeout:120000}, async t => {
  const {openNativeAsk}=await import('./helpers/native-ask-fixture.mjs');
  const h=await openNativeAsk();t.after(()=>h.close());const {page}=h;
  const card=page.locator('.laolao-ask');
  const draft=page.locator('.agent-chat__composer-combobox textarea').first();
  assert.deepEqual(await page.evaluate(r=>{
    const parse=window.__laolaoAskUser.parseRecord;
    return [parse('[[PINKIE_ASK_V1]]'+JSON.stringify(r)),parse('missing marker'),parse('[[PINKIE_ASK_V1]]{"question":"invalid","options":[]}')];
  },record),[record,null,null]);
  await draft.fill('不发送的草稿');
  await h.sendEvent(record,{foreign:true});await h.sendEvent(record,{isError:true});
  assert.equal(await card.count(),0);
  await h.sendEvent(record);
  await card.waitFor();
  assert.equal(await card.count(),1);
  assert.equal(await card.evaluate(n=>n.closest('openclaw-chat-pane')!==null),true);
  assert.match(await card.locator('img').getAttribute('src'), /laolao-pinkie-status-asking\.png$/);
  assert.equal(await card.locator('img').evaluate(n=>n.complete&&n.naturalWidth>0),true);
  const sent=()=>page.evaluate(()=>window.__fake.log.filter(x=>x.kind==='normal-send'));
  assert.deepEqual(await sent(),[]);
  // Spy on the real composer API without replacing its implementation.
  await page.evaluate(()=>{
    const state=document.querySelector('openclaw-chat-pane').state;
    const original=state.handleSendChat;
    window.__askComposerCalls=[];
    state.handleSendChat=function(...args){window.__askComposerCalls.push(args);return original.apply(this,args);};
  });
  await card.getByRole('button',{name:/甲/}).click();
  await page.waitForFunction(()=>window.__fake.log.some(x=>x.kind==='normal-send'));
  const message='【回答碧琪的提问】下一步？\n我的选择：甲';
  assert.deepEqual((await sent()).map(x=>x.message),[message]);
  assert.deepEqual(await page.evaluate(()=>window.__askComposerCalls),[[message,{restoreDraft:true}]]);
  await card.waitFor({state:'detached'});
  assert.equal(await draft.inputValue(),'不发送的草稿');
  assert.deepEqual(h.pageErrors,[]);assert.deepEqual(h.failedRequests,[]);
  assert.match(await nativeCss(), /@media\s*\(prefers-reduced-motion:\s*reduce\)[^{]*\{[^}]*\.laolao-ask/);
});
test('chat.history restores only a last unanswered ask result; a real user reply prevents restore', {timeout:180000}, async t=>{
  const {openNativeAsk}=await import('./helpers/native-ask-fixture.mjs');
  for(const answered of [false,true]){
    const messages=[{role:'user',content:[{type:'text',text:'问我'}],timestamp:1795146300000},{role:'toolResult',toolName:'ask_user',toolCallId:record.id,content:[{type:'text',text:'[[PINKIE_ASK_V1]]'+JSON.stringify(record)}],timestamp:1795146400000},...(answered?[{role:'user',content:[{type:'text',text:'已回复'}],timestamp:1795146500000}]:[])];
    const initScript=new Function(`Object.defineProperty(window,'__fakeSeedHistory',{configurable:true,get:()=>${JSON.stringify(messages)},set(){}});`);
    const h=await openNativeAsk({initScript});
    try{
      const card=h.page.locator('.laolao-ask');
      await h.page.waitForFunction(count=>document.querySelector('openclaw-chat-pane').state.chatMessages.length>=count,messages.length);
      if(!answered){await card.waitFor();assert.equal(await card.evaluate(n=>n.classList.contains('is-restored')),true);assert.equal(await card.locator('.laolao-ask__question').textContent(),'下一步？');}
      else {
        const last=await h.page.evaluate(()=>{const m=document.querySelector('openclaw-chat-pane').state.chatMessages.at(-1);return {role:m.role,text:typeof m.content==='string'?m.content:m.content.map(p=>p.text||'').join('')};});
        assert.deepEqual(last,{role:'user',text:'已回复'});
        assert.equal(await card.count(),0);
      }
      assert.deepEqual(h.pageErrors,[]);assert.deepEqual(h.failedRequests,[]);
    }finally{await h.close();}
  }
});
test('native tool label keeps literal ask_user localization', {timeout:120000}, async ()=>{
  const {launchRealBrowser}=await import('./visual/lib/real-harness.mjs');
  const {openNativePhrases,localizeSamples}=await import('./helpers/native-phrases.mjs');
  const b=await launchRealBrowser(process.env.PINKIE_IMAGE_UI_ENGINE||'chromium');
  try{
    const page=await openNativePhrases(b);
    assert.deepEqual(await localizeSamples(page,[{value:'ask_user',chain:[['span','chat-tool-msg-summary__label']]},{value:'ask user',chain:[['span','chat-tool-msg-summary__label']]}]),['向你提问','向你提问']);
  }finally{await b.close();}
});
test('native ask card CSS and stickers ship; no legacy head script', async () => {
  assert.doesNotMatch(fragment,/laolao-ask-user\.js/);
  assert.match(await nativeCss(), /\.laolao-ask\{/);
  for (const name of STICKERS) assert.ok(fs.statSync(path.join(root, `ui/assets/laolao-pinkie-status-${name}.png`)).size > 10_000);
  assert.ok(windows.startsWith('﻿'));
});
