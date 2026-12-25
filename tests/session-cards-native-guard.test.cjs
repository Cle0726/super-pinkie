const assert=require('node:assert/strict');
const {test}=require('node:test');
// After the pinned native Core cutover there is no renderer for a version
// that has no native starter. That historic fallback was the retired script,
// not a current supported owner. Test the actual native singleton instead;
// old bare gateway acknowledgements remain covered in session-card-buttons.
test('standalone native cards install one owner without an injection and repeated start is idempotent',{timeout:90000},async t=>{
  const {nativeCardPage}=await import('./helpers/native-session-cards.mjs');
  const {page,card}=await nativeCardPage(t,{cards:[{id:'p',kind:'proposal',state:'pending',title:'合成提案',summary:'核验',initiation:'offer'}]});
  const owner=await page.evaluateHandle(()=>window.__pinkieStartSessionCards);
  assert.equal(await page.evaluate(()=>window.__pinkieStartSessionCards()),true);
  assert.equal(await page.evaluate(()=>window.__pinkieStartSessionCards()),true);
  await page.evaluate(()=>window.dispatchEvent(new Event('resize')));
  assert.equal(await owner.evaluate(fn=>fn===window.__pinkieStartSessionCards),true);
  assert.equal(await card('p').count(),1);
  await card('p').locator('.pinkie-session-card__primary').click();
  assert.equal(await page.evaluate(()=>window.cardProbe.pending.length),1);
});

test('an already installed declining owner is not overwritten or doubled by compiled native boot',{timeout:90000},async t=>{
  const {nativeCardPage}=await import('./helpers/native-session-cards.mjs');
  const {page,card}=await nativeCardPage(t,{declinedOwner:true,cards:[{id:'p',kind:'proposal',state:'pending',title:'合成提案',summary:'核验',initiation:'offer'}]});
  assert.equal(await page.evaluate(()=>window.__pinkieStartSessionCards===window.cardOwnerSentinel&&window.__pinkieStartSessionCards()===false),true);
  await page.evaluate(()=>new Promise(resolve=>setTimeout(resolve,300)));
  assert.equal(await card('p').count(),0,'declined explicit owner must not start a second renderer');
  assert.deepEqual(await page.evaluate(()=>window.cardProbe.calls),[]);
});
