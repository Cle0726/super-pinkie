// B12 uses the actual candidate Control UI bundle. Remove only the five
// native table entries in the negative-control response, not a copied table.
const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
let browser,openNativePhrases,localizeSamples;
before(async()=>{
  const {launchRealBrowser}=await import('./visual/lib/real-harness.mjs');
  ({openNativePhrases,localizeSamples}=await import('./helpers/native-phrases.mjs'));
  browser=await launchRealBrowser();
});
after(async()=>browser?.close());
const B12 = [
  ['No scheduled jobs yet.', '还没有定时任务。'],
  ['Create one from a plain-language prompt; advanced fields can wait.', '用一句话说清要做什么就能建一个，高级选项以后再填。'],
  ['Clear or change filters to see scheduled jobs.', '清除或修改筛选条件，就能看到定时任务。'],
  ['Browser enabled', '启用浏览器'],
  ['Tool profile', '工具档位'],
];
const cron=[['openclaw-cron-page',''],['div','cron-jobs-empty'],['p','']];
const qs=[['div','qs-card'],['div','qs-row'],['span','qs-row__label']];
const places=[cron,cron,cron,qs,qs];
async function run(samples,transform){
  const page=await openNativePhrases(browser,transform);
  try{return await localizeSamples(page,samples);}
  finally{await page.close();}
}
test('B12：/cron 空状态三句、设置弹层安全卡两行显示中文（前后空白留着）',async()=>{
  const samples=B12.flatMap(([en],i)=>[en,`\n  ${en}\n`].map(value=>({value,chain:places[i]})));
  assert.deepEqual(await run(samples),B12.flatMap(([,zh])=>[zh,`\n  ${zh}\n`]));
});
test('B12：用户 / 助手正文、代码里写着同样的英文时原样保留',async()=>{
  const body=[['div','chat-group user'],['div','chat-bubble'],['div','chat-text']];
  const assistant=[['div','chat-group assistant'],['div','chat-bubble'],['div','chat-text']];
  const code=[['pre',''],['code','']];
  const samples=B12.flatMap(([en])=>[body,assistant,code].map(chain=>({value:en,chain})));
  assert.deepEqual(await run(samples),samples.map(x=>x.value));
});
test('B12 反例：把这几行词条从原生构建里拿掉，五句都还是英文',async()=>{
  const escape=s=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
  const quoted=s=>`(?:${['"',"'",'`'].map(q=>escape(q+s+q)).join('|')})`;
  let removed=0;
  const strip=source=>B12.reduce((src,[en,zh])=>{
    const re=new RegExp(`\\[\\s*${quoted(en)}\\s*,\\s*${quoted(zh)}\\s*\\]`,'g');
    const matches=[...src.matchAll(re)];
    assert.equal(matches.length,1,en+' exact native table entry');
    removed+=matches.length;
    const i=matches[0].index,end=i+matches[0][0].length;
    const before=src.slice(0,i).match(/,\s*$/);
    const after=src.slice(end).match(/^\s*,/);
    if(after)return src.slice(0,i)+src.slice(end+after[0].length);
    assert.ok(before,en+' table entry separator');
    return src.slice(0,i-before[0].length)+src.slice(end);
  },source);
  const samples=B12.map(([en],i)=>({value:en,chain:places[i]}));
  assert.deepEqual(await run(samples,strip),samples.map(x=>x.value));
  assert.equal(removed,B12.length);
});
