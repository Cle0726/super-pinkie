const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const read=file=>fs.readFileSync(path.join(__dirname,'..',file),'utf8');

test('typed chat does not snapshot or clone assistant history for voice', {timeout:120_000}, async t=>{
  const {verifyNativeLiveVoice}=await import('./helpers/live-voice-native.mjs');
  await verifyNativeLiveVoice(t);
});

test('phrase localization scans body only at startup and observes app-local changes',async t=>{
  const {launchRealBrowser}=await import('./visual/lib/real-harness.mjs');
  const {openNativePhrases}=await import('./helpers/native-phrases.mjs');
  const browser=await launchRealBrowser(process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium');
  t.after(()=>browser.close());
  const instrumented={newPage:async options=>{
    const page=await browser.newPage(options);
    await page.addInitScript(()=>{
      localStorage.setItem('openclaw.i18n.locale','zh-CN');
      const scanLog=[],watchLog=[];
      window.__phraseTestLog={scanLog,watchLog};
      const walker=Document.prototype.createTreeWalker;
      Document.prototype.createTreeWalker=function(root,...args){
        scanLog.push(root===document.body?'body':root.id||root.nodeName);
        return walker.call(this,root,...args);
      };
      const observe=MutationObserver.prototype.observe;
      MutationObserver.prototype.observe=function(root,options){
        watchLog.push({root:root===document.body?'body':root.id||root.nodeName,options});
        return observe.call(this,root,options);
      };
      document.addEventListener('DOMContentLoaded',()=>{
        const app=document.createElement('div');
        app.id='openclaw-mount-fallback';
        document.body.append(app);
      });
    });
    return page;
  }};
  const page=await openNativePhrases(instrumented);
  t.after(()=>page.close());
  await page.waitForFunction(()=>document.querySelector('#openclaw-mount-fallback')?.dataset.pinkieLocalizedWatch==='1');
  const initial=await page.evaluate(()=>window.__phraseTestLog);
  assert.equal(initial.scanLog.filter(x=>x==='body').length,1);
  const phraseWatch=initial.watchLog.filter(x=>x.options.attributeFilter?.includes('placeholder'));
  assert.deepEqual(phraseWatch.map(x=>x.root),['openclaw-mount-fallback']);
  assert.deepEqual(phraseWatch[0].options.attributeFilter,['title','aria-label','alt','placeholder']);
  assert.equal(phraseWatch[0].options.characterData,true);
  assert.equal(phraseWatch[0].options.subtree,true);
  assert.equal(phraseWatch[0].options.childList,true);
  await page.evaluate(()=>{
    document.title='OpenClaw dashboard';
    const app=document.querySelector('#openclaw-mount-fallback');
    const item=document.createElement('button');
    item.id='local-added';
    item.textContent='New messages';
    app.append(item);
    const outside=document.createElement('span');
    outside.id='outside';
    outside.textContent='Close navigation';
    document.body.append(outside);
  });
  await page.waitForFunction(()=>document.querySelector('#local-added')?.textContent==='有新消息'&&document.title==='C.le. dashboard');
  await page.evaluate(()=>{
    const item=document.querySelector('#local-added');
    item.setAttribute('title','Open session menu');
    item.setAttribute('aria-label','Close navigation');
    item.firstChild.nodeValue='Try again';
  });
  await page.waitForFunction(()=>{const e=document.querySelector('#local-added');return e?.textContent==='再试一次'&&e.title==='打开会话菜单'&&e.getAttribute('aria-label')==='收起导航';});
  const final=await page.evaluate(()=>({log:window.__phraseTestLog,outside:document.querySelector('#outside').textContent}));
  assert.equal(final.log.scanLog.filter(x=>x==='body').length,1,'no deferred/full-body rescan');
  assert.ok(final.log.scanLog.includes('local-added'));
  assert.equal(final.outside,'Close navigation','portal churn outside the application is not traversed');
});

test('stream cursor is owned by the native boot, with observer behavior checked in the browser',()=>{
  // stream-fx-retirement-real.test.mjs instruments real MutationObservers and
  // proves cleanup both on finish and removal, plus no idle mutation loop.
  assert.doesNotMatch(read('ui/injections/laolao-head.fragment.html'),/laolao-stream-fx\.js/);
  assert.doesNotMatch(read('ui/injections/regions.json'),/laolao-stream-fx\.js/);
});
