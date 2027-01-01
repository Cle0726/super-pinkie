const {test}=require('node:test');
const assert=require('node:assert/strict');

// Exercise the actual compiled skin, native rail mount, and renderer with
// the official Control UI package. The old source-VM fixture could not
// exercise the native ref/mode-event lifecycle or the real asset.
test('party stays off the visible rail but retains its native guard across rail replacement', {timeout:180000}, async t=>{
  const {withNativeRail,ENTRY_ORDER,ENTRY_NOTICE}=await import('./helpers/native-rail-entry-check.mjs');
  await withNativeRail(async({page,context,pageErrors})=>{
    const party=page.locator('#pinkie-party-entry');
    const rail=page.locator('.chat-workspace-rail');
    const shape=await party.evaluate(el=>({parent:el.parentElement.classList.contains('chat-workspace-rail'),tag:el.tagName,type:el.type,title:el.title,href:el.getAttribute('href'),text:el.textContent,icon:el.querySelector('svg.pinkie-ic')?.getAttribute('data-pinkie-ic'),images:el.querySelectorAll('img').length}));
    assert.deepEqual(shape,{parent:true,tag:'BUTTON',type:'button',title:'派对空间（开发中）',href:null,text:'派对空间',icon:'party-space',images:0});
    assert.ok(await party.isHidden());
    assert.equal(await page.getByRole('button',{name:'派对空间'}).count(),0);
    assert.deepEqual(await rail.evaluate((node,ids)=>[...node.children].map(el=>el.id).filter(id=>ids.includes(id)),ENTRY_ORDER),ENTRY_ORDER);
    assert.equal(await page.locator('script[src*="laolao-party-entry.js"]').count(),0);
    assert.equal(await page.locator('#pinkie-party-entry-style').count(),1);
    assert.ok(!(await page.evaluate(()=>window.__pinkieQuiet.list().map(x=>x.name))).includes('party-entry'));
    const url=page.url(),composer=page.locator('.agent-chat__composer-combobox textarea:visible,.agent-chat__input textarea:visible').first();
    const draft='合成草稿，保留不发送';
    await composer.fill(draft);
    await page.evaluate(()=>{
      window.__testPartyNativeCalls=[];
      Object.defineProperty(window,'webkit',{value:{messageHandlers:{laolaoParty:{postMessage:value=>window.__testPartyNativeCalls.push(value)}}},configurable:true});
    });
    const outbound=[];
    const block=route=>{outbound.push(route.request().url());return route.abort()};
    await context.route(url=>url.port==='18889'||url.pathname.startsWith('/party/'),block);
    // A programmatic activation still must not open the independent service.
    await party.dispatchEvent('click');
    await page.getByText(ENTRY_NOTICE,{exact:true}).waitFor({state:'visible'});
    assert.equal(page.url(),url);
    assert.equal(context.pages().length,1);
    assert.equal(await composer.inputValue(),draft);
    assert.deepEqual(outbound,[]);
    assert.deepEqual(await page.evaluate(()=>window.__testPartyNativeCalls),[]);
    // Move the old entry outside its rail, then trigger the production mode
    // sync repeatedly. It must remove the old node, not duplicate it.
    await page.evaluate(()=>{
      document.body.append(document.querySelector('#pinkie-party-entry'));
      window.dispatchEvent(new Event('laolao:modechange'));
      window.dispatchEvent(new Event('laolao:modechange'));
    });
    await rail.locator('#pinkie-party-entry').waitFor({state:'attached'});
    assert.ok(await party.isHidden());
    assert.equal(await party.count(),1);
    assert.deepEqual(await rail.evaluate((node,ids)=>[...node.children].map(el=>el.id).filter(id=>ids.includes(id)),ENTRY_ORDER),ENTRY_ORDER);
    // Native mode sync is also invoked after rail rerender. A replacement
    // rail receives exactly one entry; without the rail no entry may float.
    await page.evaluate(()=>{
      const old=document.querySelector('.chat-workspace-rail');
      const replacement=old.cloneNode(false);
      old.replaceWith(replacement);
      window.dispatchEvent(new Event('laolao:modechange'));
    });
    await rail.locator('#pinkie-party-entry').waitFor({state:'attached'});
    assert.ok(await party.isHidden());
    await rail.locator('#pinkie-appearance-entry').waitFor();
    assert.equal(await page.locator('#pinkie-appearance-entry').count(),1);
    assert.equal(await party.count(),1);
    await page.evaluate(()=>{
      document.body.append(document.querySelector('#pinkie-party-entry'));
      document.querySelector('.chat-workspace-rail').remove();
      window.dispatchEvent(new Event('laolao:modechange'));
    });
    await party.waitFor({state:'detached'});
    assert.deepEqual(pageErrors,[]);
  });
});
