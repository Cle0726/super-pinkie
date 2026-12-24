// 上游中文包把 common.light 译成「浅睡」（和梦境 phase.light 撞了词），配色键会显示「颜色模式：浅睡」。
// 上游模板（ui/runtime/index-*.js，openclaw-theme-mode-toggle）：
//   <openclaw-tooltip .content=${e}><button class="theme-mode-toggle" aria-label=${e}>…
//   e = D(`common.colorModeOption`, {mode: D(`common.light` | `common.dark` | `common.system`)})
// 覆盖层只在配色键上把它统一成「配色：浅色 / 深色 / 跟随系统」；tooltip 的文字来自 .content，
// 弹出层挂在 body 上、不经过观察器，所以要连 .content 一起改。正文和梦境里的「浅睡」不能动。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = (rel) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');

const cases = [
  ['颜色模式：浅睡', '配色：浅色'],
  ['颜色模式：深色', '配色：深色'],
  ['颜色模式：系统', '配色：跟随系统'],
  ['顏色模式：淺層', '顏色模式：淺色'],
  ['Color mode: Light', '配色：浅色'],
];
for (const mode of ['chat','metre']) {
  const where=mode==='metre'?'Metre':'碧琪';
  test(`${where}：配色键的 aria-label 和 tooltip 文字从上游中文包统一成「配色：…」`,async()=>{
    const {withNativePhrases,closePhrases}=await import('./helpers/native-phrases-real.mjs');
    try{
      const results=await withNativePhrases(page=>page.evaluate(({mode,cases})=>{
        const root=document.documentElement,prev=root.getAttribute('data-laolao-mode');root.setAttribute('data-laolao-mode',mode);
        try{return cases.map(([upstream])=>{
          const app=document.createElement('div'),tip=document.createElement('openclaw-tooltip'),button=document.createElement('button');
          tip.content=upstream;button.className='theme-mode-toggle';button.setAttribute('aria-label',upstream);tip.append(button);app.append(tip);
          window.Pinkie.phrases.localizeAddedSubtree(app);window.Pinkie.phrases.localizeAddedSubtree(app);
          return [button.getAttribute('aria-label'),tip.content];
        });}finally{if(prev===null)root.removeAttribute('data-laolao-mode');else root.setAttribute('data-laolao-mode',prev);}
      },{mode,cases}));
      assert.deepEqual(results,cases.map(([,ours])=>[ours,ours]));
    }finally{await closePhrases();}
  });
  test(`${where}：配色键以外同样的字不动，梦境的「浅睡」不动`, async()=>{
    const {withNativePhrases,closePhrases}=await import('./helpers/native-phrases-real.mjs');
    try{
      const result=await withNativePhrases(page=>page.evaluate(mode=>{
        const root=document.documentElement,prev=root.getAttribute('data-laolao-mode');root.setAttribute('data-laolao-mode',mode);
        try{
          const app=document.createElement('div');app.innerHTML='<button class="dreams-phase" title="颜色模式：浅睡" aria-label="浅睡"></button><span class="dreams-phase__label">浅睡</span><div class="chat-bubble"><div class="chat-text">颜色模式：浅睡</div></div><span class="loose">颜色模式：浅睡</span>';
          window.Pinkie.phrases.localizeAddedSubtree(app);
          return [app.querySelector('button').title,app.querySelector('button').getAttribute('aria-label'),...['.dreams-phase__label','.chat-text','.loose'].map(s=>app.querySelector(s).textContent)];
        }finally{if(prev===null)root.removeAttribute('data-laolao-mode');else root.setAttribute('data-laolao-mode',prev);}
      },mode));
      assert.deepEqual(result,['颜色模式：浅睡','浅睡','浅睡','颜色模式：浅睡','颜色模式：浅睡']);
    }finally{await closePhrases();}
  });
}

test('改名后 classic-shell 仍认得出配色键和浅色档', () => {
  const source = read('ui/injections/laolao-classic-shell.js');
  assert.ok(source.includes('[aria-label^="配色"]'));
  assert.ok(source.includes('/浅/.test(label) ? "浅色"'));
});
