import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {launchRealBrowser} from './visual/lib/real-harness.mjs';
import {openNativeCleStage} from './helpers/native-cle-stage-fixture.mjs';

test('live Three.js canvas and static steps keep their original dimensions and streaming respects reduced motion', async t => {
  const file = name => readFileSync(new URL('../ui/injections/' + name, import.meta.url), 'utf8');
  assert.match(file('laolao-head.fragment.html'), /href="\/laolao-chat-live\.css\?v=@hash"/);
  const ink = file('laolao-chat-live.css').split('\n').filter(line=>line.includes('::highlight(pinkie-ink-'));
  assert.equal(ink.length, 7);
  for (const line of ink) assert.match(line, /^\.chat-bubble\.streaming \.chat-text::highlight\(pinkie-ink-/);
  const browser = await launchRealBrowser();
  t.after(() => browser.close());
  const page = await openNativeCleStage(browser);
  await page.addStyleTag({content: file('laolao-chat-live.css')});
  for (const name of ['dom-watch','chat-live','process-card']) {
    await page.addScriptTag({content:file('laolao-' + name + '.js')});
  }
  await page.evaluate(() => {
    document.documentElement.removeAttribute('data-pinkie-lite');
    window.__pinkieMotion.set(true);
    document.body.innerHTML = '<div class="pinkie-public-progress"><summary class="pinkie-process__summary">' +
      '<span class="cle-glyph cle-glyph--live"><canvas style="width:100%;height:100%"></canvas></span>' +
      '<span class="cle-glyph cle-glyph--static"></span></summary><div class="chat-thread"><div class="chat-group assistant r3-in--assistant"><div class="chat-bubble streaming fade-in" data-pinkie-streaming="true"><div class="chat-text"><p>旧段落</p></div><span class="pinkie-stream-cursor"></span></div></div></div></div>';
  });
  const size = selector => page.locator(selector).evaluate(el => [el.offsetWidth,el.offsetHeight]);
  const badge = () => page.locator('.chat-bubble').evaluate(el => getComputedStyle(el,'::after').content);
  for (const width of [1280,375]) {
    await page.setViewportSize({width,height:680});
    assert.deepEqual(await size('.cle-glyph--live canvas'),[46,22]);
    assert.deepEqual(await size('.cle-glyph--static'),[46,22]);
  }
  assert.equal(await badge(),'none');
  assert.equal(await page.locator('.pinkie-stream-cursor').isVisible(),false);
  await page.evaluate(()=>window.__pinkieMotion.set(false));
  assert.equal(await badge(),'none');
  const bubble=page.locator('.chat-bubble');
  assert.equal(await bubble.evaluate(el=>getComputedStyle(el).animationName),'pinkie-arrive');
  assert.equal(await page.locator('.chat-group').evaluate(el=>getComputedStyle(el).transform),'none');
  const text=page.locator('.chat-text');
  const highlighted = () => page.evaluate(()=>[...CSS.highlights].filter(([key])=>key.startsWith('pinkie-ink-'))
    // Highlight buckets are ordered by fade phase, not by text position.
    .flatMap(([,h])=>[...h]).sort((a,b)=>a.startContainer===b.startContainer
      ? a.startOffset-b.startOffset
      : a.startContainer.compareDocumentPosition(b.startContainer)&Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1)
    .map(r=>r.startContainer.data.slice(r.startOffset,r.endOffset)).join(''));
  async function settle() {
    await page.waitForFunction(()=>![...CSS.highlights.keys()].some(k=>k.startsWith('pinkie-ink-')));
  }
  async function chunk(html) {
    await text.evaluate(htmlNode=>htmlNode.parentElement.parentElement.classList.remove('r3-in--assistant'));
    await text.evaluate((el, value)=>el.innerHTML=value,html);
    await page.waitForFunction(()=>[...CSS.highlights.keys()].some(k=>k.startsWith('pinkie-ink-')));
  }
  await chunk('<div class="markdown-plain-text-fallback">旧段落</div>');
  await settle();
  await text.evaluate(el=>{el.firstElementChild.firstChild.data+='继续输出';});
  await page.waitForFunction(()=>[...CSS.highlights.keys()].some(k=>k.startsWith('pinkie-ink-')));
  assert.match(await highlighted(),/继续输出/);
  await settle();
  await chunk('<p>旧段落</p><p>第一行</p>');
  await settle();
  await chunk('<p>旧段落</p><p>第一行</p><p><strong>新增</strong>内容👩‍💻</p>');
  const fading = await highlighted();
  assert.doesNotMatch(fading,/旧段落|第一行/);
  assert.match(fading,/新增|内容|👩‍💻/);
  assert.equal(await text.innerText().then(s=>s.replace(/\s/g,'')),'旧段落第一行新增内容👩‍💻');
  await settle();
  await page.evaluate(()=>window.__pinkieMotion.set(true));
  await text.evaluate(el=>el.insertAdjacentHTML('beforeend','<p>静态输出</p>'));
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
  assert.equal(await highlighted(),'');
});

test('command rows fade in place and the last command stops glowing as soon as execution ends', async t => {
  const browser = await launchRealBrowser();
  t.after(() => browser.close());
  const page = await openNativeCleStage(browser);
  await page.addStyleTag({content:readFileSync(new URL('../ui/injections/laolao-tool-rows.css',import.meta.url),'utf8')});
  await page.addScriptTag({content:readFileSync(new URL('../ui/injections/laolao-chat-live.js',import.meta.url),'utf8')});
  const firstFrame=await page.evaluate(()=>{
    window.__pinkieMotion.set(false);
    document.documentElement.removeAttribute('data-pinkie-lite');
    document.body.innerHTML = '<div class="chat-thread-inner"><div class="chat-group chat-group--process"><details class="pinkie-process" open data-live="1"><summary class="pinkie-process__summary"></summary><div class="pinkie-process__rows"></div></details></div></div>';
    const stage=window.Pinkie.cleStage.controller;
    stage.handleGatewayEvent({event:'agent',payload:{stream:'lifecycle',data:{phase:'start'}}});
    stage.scan();
    const rows=document.querySelector('.pinkie-process__rows');
    for (let i=0;i<2;i++) {
      const group=document.createElement('div');
      group.className='chat-group tool chat-group--timeline-step';
      group.dataset.messageId='tool:fixture:run-'+i;
      group.innerHTML='<div class="chat-group-messages"><button class="chat-tool-msg-summary" data-tool-kind="exec"><span class="chat-tool-msg-summary__names">pwd</span></button></div>';
      rows.append(group);
      stage.scan();
    }
    // Keep the active call distinct from the folded rows so .cle-run stays visible under single-line intent summary.
    stage.handleGatewayEvent({event:'agent',payload:{stream:'tool',data:{phase:'start',name:'exec',toolCallId:'run-live',args:{command:'pwd'}}}});
    stage.scan();
    // Sample the first frame here: a second Playwright round trip can outlast
    // the 260ms animation, which now removes data-bump on animationend.
    const btn=document.querySelector('.cle-run');
    return [btn.parentElement,btn.querySelector('b'),btn.querySelector('span'),btn.querySelector('i')]
      .map(el=>getComputedStyle(el).animationName);
  });
  const run=page.locator('.cle-run');
  const animations=()=>run.evaluate(btn=>[btn.parentElement,btn.querySelector('b'),btn.querySelector('span'),btn.querySelector('i')].map(el=>getComputedStyle(el).animationName));
  assert.deepEqual(firstFrame,['tr-step-in','tr-update','tr-update','tr-exec']);
  await page.waitForFunction(()=>!document.querySelector('.cle-run')?.hasAttribute('data-bump'),null,{timeout:3500});
  assert.deepEqual((await animations()).slice(1),['none','none','tr-exec']);
  assert.equal(await run.evaluate(btn=>btn.parentNode.getAnimations({subtree:true}).some(a=>a.effect.getKeyframes().some(k=>k.transform))),false);
  await page.evaluate(()=>{
    const stage=window.Pinkie.cleStage.controller;
    stage.handleGatewayEvent({event:'agent',payload:{stream:'tool',data:{phase:'result',name:'exec',toolCallId:'run-live'}}});
    stage.handleGatewayEvent({event:'agent',payload:{stream:'assistant',data:{phase:'update'}}});
    stage.scan();
  });
  await page.waitForFunction(()=>document.querySelector('.cle-status').dataset.kind==='reply',null,{timeout:3500});
  assert.equal((await animations())[3],'none');
  await page.evaluate(()=>{
    const stage=window.Pinkie.cleStage.controller;
    stage.handleGatewayEvent({event:'agent',payload:{stream:'tool',data:{phase:'start',name:'exec',toolCallId:'run-2',args:{command:'pwd'}}}});
    stage.scan();
    window.__pinkieMotion.set(true);
  });
  assert.deepEqual(await animations(),['none','none','none','none']);
  await page.evaluate(()=>{window.__pinkieMotion.set(false);document.querySelector('.pinkie-process').setAttribute('data-cle-ended','')});
  assert.equal((await animations())[3],'none');
});
