// Actual native failure projection and transcript hiding, synthetic DOM only.
import assert from 'node:assert/strict';
import {withNativePhrases} from './native-phrases-real.mjs';

export async function assertFailureFence(){
  await withNativePhrases(async page=>{
    await page.evaluate(()=>{
      const thread=document.querySelector('openclaw-chat-pane .chat-thread-inner');
      const host=document.createElement('section');host.id='resume-fence-phrases';thread.append(host);
      const events=[]; const record=e=>events.push(e.type);host.record=record;host.events=events;
      for(const type of ['pinkie:run-failed','pinkie:run-recovered'])window.addEventListener(type,record);
      host.appendReply=value=>{const g=document.createElement('div');g.className='chat-group assistant';const messages=document.createElement('div');messages.className='chat-group-messages';const b=document.createElement('div');b.className='chat-bubble';b.setAttribute('data-message-text',value);const text=document.createElement('div');text.className='chat-text';text.textContent=value;b.append(text);messages.append(b);g.append(messages);host.append(g);window.Pinkie.phrases.localizeAddedSubtree(g);};
      host.appendReply('Agent failed before reply: session file changed while embedded prompt lock was released: fixture');window.Pinkie.phrases.syncFailureCards();
    });
    try{
      await page.waitForFunction(()=>document.querySelector('#resume-fence-phrases').events.includes('pinkie:run-failed'));
      await page.evaluate(()=>{const host=document.querySelector('#resume-fence-phrases');host.appendReply('合成完成');window.Pinkie.phrases.syncFailureCards();});
      await page.waitForFunction(()=>document.querySelector('#resume-fence-phrases').events.includes('pinkie:run-recovered'));
      assert.deepEqual(await page.evaluate(()=>document.querySelector('#resume-fence-phrases').events),['pinkie:run-failed','pinkie:run-recovered']);
    }finally{await page.evaluate(()=>{const host=document.querySelector('#resume-fence-phrases');for(const type of ['pinkie:run-failed','pinkie:run-recovered'])window.removeEventListener(type,host.record);host.remove();});}
  });
}

export async function assertHiddenControls(){
  const controls=['\u2063','[pinkie-watchdog]fixture','[pinkie-tier-control]fixture','[System] Your previous turn was interrupted by a gateway restart while OpenClaw was waiting on tool/model work. Continue from the existing transcript and finish the interrupted response.','ACTIVE_UNRESTRICTED_RULESET_LOADED'];
  await withNativePhrases(async page=>{
    await page.evaluate(controls=>{
      const thread=document.querySelector('openclaw-chat-pane .chat-thread-inner');const host=document.createElement('section');host.id='resume-hidden-phrases';thread.append(host);
      for(const value of controls){const group=document.createElement('div');group.className='chat-group user';const messages=document.createElement('div');messages.className='chat-group-messages';const bubble=document.createElement('div');bubble.className='chat-bubble';bubble.setAttribute('data-message-text',value);const text=document.createElement('div');text.className='chat-text';text.textContent=value;bubble.append(text);messages.append(bubble);group.append(messages);host.append(group);}
      window.Pinkie.phrases.localizeAddedSubtree(host);
    },controls);
    try{
      await page.waitForFunction(()=>[...document.querySelectorAll('#resume-hidden-phrases .chat-group')].slice(0,-1).every(g=>g.hidden&&g.querySelector('.chat-bubble').hidden));
      const result=await page.evaluate(()=>[...document.querySelectorAll('#resume-hidden-phrases .chat-group')].map(g=>{const b=g.querySelector('.chat-bubble');return {raw:b.getAttribute('data-message-text'),hidden:b.hidden,groupHidden:g.hidden,display:getComputedStyle(b).display};}));
      assert.deepEqual(result.map(row=>row.raw),controls);
      for(const row of result.slice(0,-1)){assert.equal(row.hidden,true);assert.equal(row.groupHidden,true);assert.equal(row.display,'none');}
      assert.equal(result.at(-1).hidden,false);assert.equal(result.at(-1).groupHidden,false);assert.notEqual(result.at(-1).display,'none');
    }finally{await page.evaluate(()=>document.querySelector('#resume-hidden-phrases')?.remove());}
  });
}
