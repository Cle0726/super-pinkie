const {test,before,after} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = (rel) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');

let browser,openNativePhrases,localizeSamples,stagePage,nativeStageRows,nativeStageCalls;
before(async()=>{
  const {launchRealBrowser}=await import('./visual/lib/real-harness.mjs');
  ({openNativePhrases,localizeSamples}=await import('./helpers/native-phrases.mjs'));
  const stageFixture=await import('./helpers/native-cle-stage-fixture.mjs');
  ({nativeStageRows,nativeStageCalls}=stageFixture);
  browser=await launchRealBrowser(process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium');
  stagePage=await stageFixture.openNativeCleStage(browser);
});
after(async()=>browser?.close());

test('web search, page fetch and own tools are no longer counted as files or commands', async () => {
  const calls=[
    ['web_search',undefined,'search'], ['pinkie_search',undefined,'search'],
    ['web_fetch',undefined,'fetch'], ['app_browser',undefined,'browse'],
    ['learning_activity',{action:'present',kind:'single_choice'},'quiz'],
    ['learning_activity',{action:'present',kind:'function_plot'},'lab'],
    ['learning_activity',{action:'resolve'},'grade'],
    ['pinkie_session_start',undefined,'session'], ['code_edit',undefined,'edit'],
    ['run_tests',undefined,'test'],
  ];
  // The old VM intentionally had no global tool-kind refiner. Verify that
  // same native fallback, then restore the real compiled classifier and also
  // verify its more specific dispatch projection (the deployed old stage
  // delegated to that refiner as well).
  const removed=await stagePage.evaluate(()=>{
    const key='__pinkieToolKind',desc=Object.getOwnPropertyDescriptor(window,key);
    if(!desc||typeof desc.value?.refine!=='function')throw Error('native refiner missing');
    window[Symbol.for('test.stage.refiner')]=desc;
    return Reflect.deleteProperty(window,key);
  });
  assert.equal(removed,true);
  try {
    const actual=await nativeStageCalls(stagePage,calls.map(([name,args])=>({name,args})));
    assert.deepEqual(actual.map(row=>row?.kind),calls.map(row=>row[2]));
    const labels=['Web Search','exec','read','some_new_tool'];
    const rows=await nativeStageRows(stagePage,labels.map(label=>({label})));
    assert.deepEqual(rows.kinds,['search','exec','read','exec'],'native title-cased label and unknown fallback');
  } finally {
    await stagePage.evaluate(()=>{
      const slot=Symbol.for('test.stage.refiner');
      Object.defineProperty(window,'__pinkieToolKind',window[slot]);
      delete window[slot];
    });
  }
  const refined=await nativeStageCalls(stagePage,[{name:'pinkie_session_start'}]);
  assert.equal(refined[0]?.kind,'dispatch','actual native refiner preserves the real dispatch specialization');
});

test('Chinese labels from native phrases map back to their category', async () => {
  // Preserve the previous test's exact foreign label table. The native
  // controller reads this existing compatibility bridge at render time.
  const labels={web_search:'搜索网页',learning_activity:'学习小练习',web_fetch:'看网页'};
  const names=['web_search','learning_activity','web_fetch'];
  const rows=await nativeStageRows(stagePage,names.map(name=>({label:labels[name]})),labels);
  assert.deepEqual(rows.kinds,['search','quiz','fetch']);
});

test('every category has a live verb and a finished sentence', async () => {
  // Distinct values of the legacy tool-name table, retained as expected
  // coverage rather than inferred from the same implementation under test.
  const kinds=['read','memory','write','edit','exec','test','find','search','fetch','browse','image','plan','ask','quiz','note','session','manage','models','show','computer','webgpt','cron'];
  const verbs=await stagePage.evaluate(()=>window.Pinkie.cleStage.animation.VERB);
  for(const kind of kinds){
    assert.ok(verbs[kind],`verb for ${kind}`);
    const row=await nativeStageRows(stagePage,[{kind}]);
    assert.equal(row.count,1);
    assert.ok(row.label,`finished sentence for ${kind}`);
    assert.doesNotMatch(row.label,/工具$/,`own sentence for ${kind}`);
  }
});

test('finished rows read like what was done', async () => {
  for(const [kinds,expected] of [
    [['search'],'搜了 1 次网页'],
    [['search','fetch','fetch'],'搜了 1 次网页，看了 2 个网页'],
    [['quiz'],'出了一道练习'],
    [['exec','exec'],'运行了 2 个命令'],
    [['search','fetch','exec'],'搜了 1 次网页，看了 1 个网页，共 3 步'],
  ]){
    const actual=await nativeStageRows(stagePage,kinds.map(kind=>({kind})));
    assert.equal(actual.label,expected);
  }
});

test('the status line shows the search words, and a quiz shows its stem instead of "present"', async () => {
  const [search,quiz,batch]=await nativeStageCalls(stagePage,[
    {name:'web_search',args:{query:'San Francisco weather'}},
    {name:'learning_activity',args:{action:'present',kind:'single_choice',question:'直角三角形两直角边 3 和 4，斜边是？'}},
    {name:'learning_activity',args:{action:'present',kind:'batch'}},
  ]);
  assert.deepEqual({text:search.text,mono:search.mono},{text:'San Francisco weather',mono:false});
  assert.equal(quiz.text,'直角三角形两直角边 3 和 4，斜边是？');
  assert.notEqual(batch.text,'present');
});

test('tool labels are Chinese only and cover 碧琪 own tools', async () => {
    const page=await openNativePhrases(browser);
    try {
      const labels=await page.evaluate(()=>window.__pinkieToolLabels);
      const own=[...read('services/mode-architecture/index.mjs').matchAll(/registerTool\?\.\([^\n]*\{name: '([a-z_]+)'\}/g)].map(m=>m[1]);
      assert.ok(own.length>=5);
      const names=[...new Set([...own,'pinkie_session_start','learning_activity','workbench_read','code_edit','run_tests','plan_update','web_gpt_activity'])];
      for(const name of names){
        assert.ok(labels[name],`中文名 for ${name}`);
        assert.doesNotMatch(labels[name],/[a-z]{3,}_/i);
      }
      const chain=[['div','chat-group tool'],['button','chat-tool-msg-summary'],['span','chat-tool-msg-summary__label']];
      const actual=await localizeSamples(page,names.map(value=>({value,chain})));
      assert.deepEqual(actual,names.map(name=>labels[name]),'English tool name is not appended to the native rendered label');
    }finally{await page.close();}
});
