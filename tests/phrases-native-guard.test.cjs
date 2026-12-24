const test = require('node:test');
const assert = require('node:assert/strict');
test('phrases leaves an existing implementation in sole control', async () => {
  const {withNativePhrases, closePhrases}=await import('./helpers/native-phrases-real.mjs');
  try {
    const result=await withNativePhrases(page=>page.evaluate(()=>({
      same:window.Pinkie.phrases===window.__phraseOwnerFixture,
      root:document.querySelector('openclaw-app')?.hasAttribute('data-pinkie-localized-watch')||false,
      title:document.head.dataset.pinkieBrandTitleWatch||null,
    })),{initScript:()=>{
      window.Pinkie ||= {};
      const owner=Object.freeze({});
      window.Pinkie.phrases=owner;
      window.__phraseOwnerFixture=owner;
    }});
    assert.deepEqual(result,{same:true,root:false,title:null});
  }finally{await closePhrases();}
});

test('phrases registers native localization without an existing implementation',async()=>{
  const {withNativePhrases,closePhrases}=await import('./helpers/native-phrases-real.mjs');
  try{
    const result=await withNativePhrases(page=>page.evaluate(()=>({
      booted:typeof window.Pinkie?.phrases?.localizeAddedSubtree==='function',
      root:document.querySelector('openclaw-app')?.getAttribute('data-pinkie-localized-watch'),
      title:document.head.dataset.pinkieBrandTitleWatch,
      ownerValue:window.Pinkie?.phrases===false?'false':'object',
      preseedWasFalse:window.__phraseFalsePreseed===true,
    })),{initScript:()=>{window.Pinkie ||= {};window.Pinkie.phrases=false;window.__phraseFalsePreseed=window.Pinkie.phrases===false;}});
    assert.deepEqual(result,{booted:true,root:'1',title:'1',ownerValue:'object',preseedWasFalse:true},'false is not an implementation');
  }finally{await closePhrases();}
});
