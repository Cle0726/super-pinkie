// 上游中文包把 common.light 译成「浅睡」（和梦境 phase.light 撞了词），配色键会显示「颜色模式：浅睡」。
// 上游模板（ui/runtime/index-*.js，openclaw-theme-mode-toggle）：
//   <openclaw-tooltip .content=${e}><button class="theme-mode-toggle" aria-label=${e}>…
//   e = D(`common.colorModeOption`, {mode: D(`common.light` | `common.dark` | `common.system`)})
// 覆盖层只在配色键上把它统一成「配色：浅色 / 深色 / 跟随系统」；tooltip 的文字来自 .content，
// 弹出层挂在 body 上、不经过观察器，所以要连 .content 一起改。正文和梦境里的「浅睡」不能动。
const {test,before,after} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = rel => fs.readFileSync(path.join(__dirname,'..',rel),'utf8');
let browser,page;
before(async () => {
  const {launchRealBrowser}=await import('./visual/lib/real-harness.mjs');
  const {openNativePhrases}=await import('./helpers/native-phrases.mjs');
  browser=await launchRealBrowser(process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium');
  page=await openNativePhrases({newPage:opts=>browser.newPage({...opts,locale:'zh-CN'})});
  // 中文包是异步加载的，到位前按英文处理，配色键不会改；产品里语言包一到会自己补改。
  await page.waitForFunction(()=>{
    const probe=document.createElement('button');
    probe.className='theme-mode-toggle';probe.setAttribute('aria-label','颜色模式：深色');
    document.body.append(probe);
    try{window.Pinkie.phrases.localizeAddedSubtree(probe);return probe.getAttribute('aria-label')==='配色：深色';}
    finally{probe.remove();}
  },null,{timeout:15000});
});
after(async()=>{await page?.close(); await browser?.close();});

for(const mode of [null,'metre']){
  const where=mode?'Metre':'碧琪';
  test(`${where}：配色键的 aria-label 和 tooltip 文字从上游中文包统一成「配色：…」`,async()=>{
    const pairs=[
      ['颜色模式：浅睡','配色：浅色'],['颜色模式：深色','配色：深色'],
      ['颜色模式：系统','配色：跟随系统'],['顏色模式：淺層','顏色模式：淺色'],
      ['Color mode: Light','配色：浅色'],
    ];
    const actual=await page.evaluate(({mode,pairs})=>{
      if(mode)document.documentElement.dataset.laolaoMode=mode;
      else delete document.documentElement.dataset.laolaoMode;
      const app=document.createElement('div');
      document.body.append(app);
      try{
        const controls=pairs.map(([upstream])=>{
          const tip=document.createElement('openclaw-tooltip');
          tip.content=upstream;
          const button=document.createElement('button');
          button.className='theme-mode-toggle';
          button.setAttribute('aria-label',upstream);
          tip.append(button);app.append(tip);
          return {tip,button};
        });
        for(let i=0;i<2;i++)window.Pinkie.phrases.localizeAddedSubtree(app);
        return controls.map(({tip,button})=>[button.getAttribute('aria-label'),tip.content]);
      } finally {app.remove();}
    },{mode,pairs});
    for(let i=0;i<pairs.length;i++){
      assert.equal(actual[i][0],pairs[i][1],pairs[i][0]);
      assert.equal(actual[i][1],pairs[i][1],`${pairs[i][0]}（tooltip .content）`);
    }
  });

  test(`${where}：配色键以外同样的字不动，梦境的「浅睡」不动`, async()=>{
    const actual=await page.evaluate(mode=>{
      if(mode)document.documentElement.dataset.laolaoMode=mode;
      else delete document.documentElement.dataset.laolaoMode;
      const app=document.createElement('div');
      document.body.append(app);
      app.innerHTML='<button class="dreams-phase" title="颜色模式：浅睡" aria-label="浅睡"></button><span class="dreams-phase__label">浅睡</span><div class="chat-bubble"><div class="chat-text">颜色模式：浅睡</div></div><span class="loose">颜色模式：浅睡</span>';
      try{
        window.Pinkie.phrases.localizeAddedSubtree(app);
        const other=app.querySelector('button');
        return [other.title,other.getAttribute('aria-label'),app.querySelector('.dreams-phase__label').textContent,app.querySelector('.chat-text').textContent,app.querySelector('.loose').textContent];
      }finally{app.remove();}
    },mode);
    assert.deepEqual(actual,['颜色模式：浅睡','浅睡','浅睡','颜色模式：浅睡','颜色模式：浅睡']);
  });
}

test('改名后 classic-shell 仍认得出配色键和浅色档', () => {
  const source = read('ui/injections/laolao-classic-shell.js');
  assert.ok(source.includes('[aria-label^="配色"]'));
  assert.ok(source.includes('/浅/.test(label) ? "浅色"'));
});
