// Native renderer and actual gateway request contract. A bare acknowledgement
// must no longer replace a card blindly: authoritative confirmation is required.
const assert=require('node:assert/strict');
const {test}=require('node:test');
const proposal={id:'p',kind:'proposal',state:'pending',title:'合成提案',summary:'合成',initiation:'own_initiative'};
const manage={id:'m',kind:'manage',state:'pending',actionName:'改名',action:'rename',target:'agent:project:other',targetTitle:'旧名',title:'新名'};
const cardError='没有收到有效的卡片确认，请刷新后再试。';
const frames=page=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
async function open(t,card){
  const {nativeCardPage}=await import('./helpers/native-session-cards.mjs');
  const h=await nativeCardPage(t,{cards:[card,{id:'other',kind:'report',title:'另一张卡片',text:'不可覆盖',childKey:'agent:project:other-card'}]});
  h.box=h.card(card.id);h.primary=h.box.locator('.pinkie-session-card__primary');h.secondary=h.box.locator('.pinkie-session-card__secondary');
  h.actionCalls=()=>h.page.evaluate(()=>window.cardProbe.calls.filter(x=>/card\.act$|manage\.confirm$/.test(x[0])));
  h.respond=payload=>h.page.evaluate(payload=>window.cardProbe.pending.shift().resolve(payload),payload);
  return h;
}
for(const [card,method,action,terminal] of [[manage,'pinkie.session.manage.confirm','run','done'],[proposal,'pinkie.session.card.act','start','started']]){
  test(card.kind+'：发准参数，busy 禁用两键且防连点，严格终态替换',{timeout:90000},async t=>{
    const h=await open(t,card);
    assert.equal(await h.primary.isDisabled(),false);
    const before=await h.box.elementHandle();
    const untouched=await h.card('other').elementHandle();
    await h.primary.click();
    assert.equal(await before.evaluate(el=>el.isConnected),false,'first repaint enters busy state');
    await h.page.waitForFunction(()=>window.cardProbe.pending.length===1);
    assert.deepEqual(await h.actionCalls(),[[method,{key:h.key,id:card.id,action},45000]]);
    assert.equal(await h.primary.isDisabled(),true);assert.equal(await h.secondary.isDisabled(),true);
    await h.box.evaluate(el=>{for(const b of el.querySelectorAll('button')){if(b.className.includes('__primary')||b.className.includes('__secondary'))b.click()}});
    assert.equal((await h.actionCalls()).length,1);
    const busyCard=await h.box.elementHandle();
    const fresh={...card,state:terminal};
    await h.respond(card.kind==='manage'?{card:fresh}:fresh);
    await h.page.waitForFunction(({id,terminal})=>document.querySelector('[data-session-card="'+id+'"]')?.dataset.state===terminal,{id:card.id,terminal});
    assert.equal(await busyCard.evaluate(el=>el.isConnected),false,'second repaint shows receipt');
    assert.equal(await untouched.evaluate(el=>el===document.querySelector('[data-session-card=other]')),true,'unrelated card stays mounted');
    assert.equal(await h.card('other').locator('.pinkie-session-card__body').innerText(),'不可覆盖');
    assert.equal(await h.primary.count(),0);assert.equal(await h.secondary.count(),0);
    assert.equal(await h.page.evaluate(()=>window.cardProbe.invalidations),1,'successful receipt invalidates the list once');
  });
  test(card.kind+'：失败保留卡片、显示错误和兜底，重试清除错误',{timeout:90000},async t=>{
    const h=await open(t,card);
    for(const [message,text] of [['网关断了','网关断了'],['','这次没有完成，请再试一次']]){
      await h.primary.click();
      const before=await h.page.evaluate(()=>window.cardProbe.calls.length);
      await h.page.evaluate(msg=>window.cardProbe.pending.shift().reject(new Error(msg)),message);
      await h.box.getByText(text,{exact:true}).waitFor({state:'visible'});
      assert.equal(await h.box.getAttribute('data-state'),'pending');assert.equal(await h.primary.isDisabled(),false);
      assert.equal(await h.page.evaluate(()=>window.cardProbe.invalidations),0,'failed action cannot invalidate list');
      assert.equal(await h.page.evaluate(n=>window.cardProbe.calls.slice(n).length,before),0,'failed action cannot request list or repaint another session');
    }
    await h.primary.click();assert.equal(await h.box.locator('.pinkie-session-card__error').count(),0);
    await h.respond(card.kind==='manage'?{card:{...card,state:terminal}}:{...card,state:terminal});
  });
  test(card.kind+'：切会话后旧按钮和迟到回包均不能写新会话',{timeout:90000},async t=>{
    const h=await open(t,card);
    for(const outcome of ['resolve','reject']){
      const old=await h.primary.elementHandle();
      await h.primary.click();
      const callsBefore=(await h.actionCalls()).length;
      const select=key=>h.page.evaluate(key=>{const url=new URL(location.href);url.searchParams.set('session',key);history.replaceState(null,'',url);window.dispatchEvent(new Event('pinkie:session-selected'))},key);
      await select('agent:project:other');
      await h.box.waitFor({state:'detached'});
      await old.evaluate(el=>el.click());
      assert.equal((await h.actionCalls()).length,callsBefore);
      if(outcome==='resolve')await h.respond(card.kind==='manage'?{card:{...card,state:terminal}}:{...card,state:terminal});
      else await h.page.evaluate(()=>window.cardProbe.pending.shift().reject(new Error('stale failure')));
      await frames(h.page);
      assert.equal(await h.box.count(),0);assert.equal(await h.page.locator('.pinkie-session-card__error').count(),0);
      await select(h.key);
      await h.box.waitFor({state:'attached'});
      assert.equal(await h.box.getAttribute('data-state'),'pending');
      assert.equal(await h.primary.isDisabled(),false,'stale response must not leave busy state');
    }
  });
  test(card.kind+'：裸 ACK 必须经同会话权威唯一终态确认，畸形/重复/外卡/未终态均拒绝',{timeout:90000},async t=>{
    const h=await open(t,card);
    for(const [payload,snapshot] of [[{ok:true},[card]],[{ok:true},[{...card,id:'foreign',state:terminal}]],[{ok:true},[{...card,state:terminal},{...card,state:terminal}]],[{ok:true,card:{...card,id:'foreign',state:terminal}},[{...card,state:terminal}]]]){
      await h.primary.click();
      const before=await h.page.evaluate(()=>window.cardProbe.calls.length);
      await h.page.evaluate(snapshot=>{window.cardProbe.cards=snapshot},snapshot);
      await h.respond(payload);
      await h.box.getByText(cardError,{exact:true}).waitFor({state:'visible'});
      assert.equal(await h.box.getAttribute('data-state'),'pending');
      assert.equal(await h.primary.isDisabled(),false);
      const calls=await h.page.evaluate(n=>window.cardProbe.calls.slice(n),before);
      if(Object.keys(payload).length===1)assert.deepEqual(calls,[[card.kind==='manage'?'pinkie.session.manage.cards':'pinkie.session.cards',{key:h.key},null]]);
      else assert.deepEqual(calls,[],'malformed modern receipt must not downgrade to bare ack');
    }
    await h.primary.click();
    await h.page.evaluate(card=>{window.cardProbe.cards=[card]}, {...card,state:terminal});
    await h.respond({ok:true});
    await h.page.waitForFunction(({id,terminal})=>document.querySelector('[data-session-card="'+id+'"]')?.dataset.state===terminal,{id:card.id,terminal});
  });
}
