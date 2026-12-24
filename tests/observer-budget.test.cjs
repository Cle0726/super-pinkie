const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const read=file=>fs.readFileSync(path.join(__dirname,'..',file),'utf8');

test('typed chat does not snapshot or clone assistant history for voice', {timeout:120_000}, async t=>{
  const {verifyNativeLiveVoice}=await import('./helpers/live-voice-native.mjs');
  await verifyNativeLiveVoice(t);
});

test('phrase localization scans body only at startup and observes app-local changes',async()=>{
  const {withNativePhrases,closePhrases}=await import('./helpers/native-phrases-real.mjs');
  try{
    await withNativePhrases(async page=>{
      const before=await page.evaluate(()=>({observers:[...window.__phraseBudget.observers],walks:[...window.__phraseBudget.walks]}));
      await page.evaluate(()=>{
        const app=document.querySelector('openclaw-app'),span=document.createElement('span');span.id='phrase-budget-local';span.textContent='网关仪表盘';app.append(span);
        const outside=document.createElement('div');outside.id='phrase-budget-outside';outside.textContent='网关仪表盘';document.body.append(outside);
      });
      await page.waitForFunction(()=>document.querySelector('#phrase-budget-local')?.textContent==='C.le. 本地工作台');
      const after=await page.evaluate(()=>{const state={observers:[...window.__phraseBudget.observers],walks:[...window.__phraseBudget.walks],outside:document.querySelector('#phrase-budget-outside').textContent};document.querySelector('#phrase-budget-local').remove();document.querySelector('#phrase-budget-outside').remove();return state;});
      const local=after.walks.find(row=>row.target==='phrase-budget-local');
      assert.ok(local,'added subtree traversed');
      const initial=before.walks.filter(row=>row.target==='BODY'&&row.site===local.site);
      assert.equal(initial.length,1,'one startup full-body localization');
      assert.equal(after.walks.filter(row=>row.target==='BODY'&&row.site===local.site).length,1,'incremental mutation does not rescan body');
      const phraseObservers=after.observers.filter(row=>row.attrs?.join(',')==='title,aria-label,alt,placeholder');
      assert.ok(phraseObservers.some(row=>row.target==='OPENCLAW-APP'),'observe app mount');
      assert.ok(!phraseObservers.some(row=>row.target==='BODY'),'no full body observer');
      assert.equal(after.outside,'网关仪表盘','body outside app is not reprocessed');
    },{initScript:()=>{
      window.__phraseBudget={walks:[],observers:[]};
      const create=document.createTreeWalker;
      document.createTreeWalker=function(root,...args){
        window.__phraseBudget.walks.push({target:root.id||root.tagName,site:new Error().stack?.split('\n')[2]?.trim()});
        return create.call(this,root,...args);
      };
      const observe=MutationObserver.prototype.observe;
      MutationObserver.prototype.observe=function(target,options){
        window.__phraseBudget.observers.push({target:target.tagName,attrs:options?.attributeFilter});
        return observe.call(this,target,options);
      };
    }});
  }finally{await closePhrases();}
});

test('stream cursor is owned by the native boot, with observer behavior checked in the browser',()=>{
  // stream-fx-retirement-real.test.mjs instruments real MutationObservers and
  // proves cleanup both on finish and removal, plus no idle mutation loop.
  assert.doesNotMatch(read('ui/injections/laolao-head.fragment.html'),/laolao-stream-fx\.js/);
  assert.doesNotMatch(read('ui/injections/regions.json'),/laolao-stream-fx\.js/);
});
