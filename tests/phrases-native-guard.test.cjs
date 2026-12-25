const test = require('node:test');
const assert = require('node:assert/strict');
let browser,openNativePhrases;
test.before(async()=>{
  const {launchRealBrowser}=await import('./visual/lib/real-harness.mjs');
  ({openNativePhrases}=await import('./helpers/native-phrases.mjs'));
  browser=await launchRealBrowser(process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium');
});
test.after(async()=>browser?.close());

async function openWithOwner(owner){
  return openNativePhrases({newPage:async options=>{
    const page=await browser.newPage(options);
    await page.addInitScript(owner=>{
      if(owner==='existing'){
        window.__phrasesOwner={localizeAddedSubtree(){},localizeWholePage(){}};
        window.Pinkie={phrases:window.__phrasesOwner};
      }else if(owner==='empty')window.Pinkie={};
      else if(owner==='false')window.Pinkie={phrases:false};
      const add=window.addEventListener;
      window.__modeListeners=0;
      window.addEventListener=function(name,...args){
        if(name==='laolao:modechange')window.__modeListeners++;
        return add.call(this,name,...args);
      };
    },owner);
    return page;
  }});
}

test('phrases leaves an existing implementation in sole control', async()=>{
  const page=await openWithOwner('existing');
  try{
    const state=await page.evaluate(()=>({
      same:window.Pinkie.phrases===window.__phrasesOwner,
      markers:document.querySelectorAll('[data-pinkie-localized-watch]').length,
      labels:window.__pinkieToolLabels,
    }));
    assert.deepEqual(state,{same:true,markers:0,labels:undefined});
  }finally{await page.close();}
});

test('phrases registers native localization without an existing implementation',async()=>{
  for(const owner of ['absent','empty','false']){
    const page=await openWithOwner(owner);
    try{
      await page.waitForFunction(()=>document.querySelector('[data-pinkie-localized-watch]'));
      const state=await page.evaluate(()=>{
        const button=document.createElement('button');
        button.textContent='New messages';
        document.body.append(button);
        window.Pinkie.phrases.localizeAddedSubtree(button);
        return {localized:button.textContent,frozen:Object.isFrozen(window.Pinkie.phrases),markers:document.querySelectorAll('[data-pinkie-localized-watch]').length};
      });
      assert.deepEqual(state,{localized:'有新消息',frozen:true,markers:1});
    }finally{await page.close();}
  }
});
