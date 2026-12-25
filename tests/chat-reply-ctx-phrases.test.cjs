// M2/M10: real bundled native localizer must touch only the scoped labels,
// preserving the split Lit bindings and never translating chat body text.
const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
let browser,openNativePhrases,localizeSamples;
before(async()=>{
  const {launchRealBrowser}=await import('./visual/lib/real-harness.mjs');
  ({openNativePhrases,localizeSamples}=await import('./helpers/native-phrases.mjs'));
  browser=await launchRealBrowser();
});
after(async()=>browser?.close());
const pill=[['div','chat-reply-pill'],['span','chat-reply-pill__label']];
const preview=[['div','chat-reply-preview'],['span','chat-reply-preview__label']];
const ctx=[['details','msg-meta'],['span','msg-meta__details'],['span','msg-meta__ctx msg-meta__ctx--warn']];
const body=[['div','chat-group user'],['div','chat-bubble'],['div','chat-text']];
async function run(chain,values) {
  const page=await openNativePhrases(browser);
  try{return await localizeSamples(page,values.map(value=>({value,chain})));}
  finally{await page.close();}
}
test('M2：引用回复条和输入框上方的预览显示中文，名字绑定不动',async()=>{
  assert.deepEqual(await run(pill,[' Replying to current message ',' Replying to msg-42 ']),[' 回复当前消息 ',' 回复 msg-42 ']);
  assert.deepEqual(await run(preview,['Replying to ','碧琪']),['回复 ','碧琪']);
});
test('M10：消息小字里的「% ctx」换成「% 上下文」，数字绑定不动',async()=>{
  assert.deepEqual(await run(ctx,['81','% ctx']),['81','% 上下文']);
});
test('正文里写着同样的英文时原样保留',async()=>{
  const values=['Replying to current message','Replying to ','% ctx'];
  assert.deepEqual(await run(body,values),values);
});
