// B12（backlog）：上游 zh-CN 包（OpenClaw 2026.7.1-2）里漏译、在原生 /cron 和设置弹层里露出英文的五句，走 laolao-phrases.js 覆盖层，只加词条。
// 原生模板（各是整段文字节点）：
//   cron-page-*.js    空状态  ${p(k?`cron.jobs.noMatching`:`cron.jobs.emptyTitle`)} / ${p(k?`cron.jobs.emptyFilteredHint`:`cron.jobs.emptyHint`)}
//   config-page-*.js  设置弹层安全卡  <span class="qs-row__label">${u(`quickSettings.security.browserEnabled`)}</span>（toolProfile 同）
// 命令面板（palette.*）上游已全是中文，不用加。反例：把这几行词条从脚本里拿掉，五句都还是英文。
const test = require('node:test');
const assert = require('node:assert/strict');
const B12 = [
  ['No scheduled jobs yet.', '还没有定时任务。'],
  ['Create one from a plain-language prompt; advanced fields can wait.', '用一句话说清要做什么就能建一个，高级选项以后再填。'],
  ['Clear or change filters to see scheduled jobs.', '清除或修改筛选条件，就能看到定时任务。'],
  ['Browser enabled', '启用浏览器'],
  ['Tool profile', '工具档位'],
];

// Real native /cron and quick settings surfaces.
const phrasesNative = import('./helpers/native-phrases-real.mjs');
test.after(async () => (await phrasesNative).closePhrases());
const cron = '<openclaw-cron-page><div class="cron-jobs-empty"><p></p></div></openclaw-cron-page>';
const quick = '<div class="qs-card"><div class="qs-row"><span class="qs-row__label"></span></div></div>';
const places = [cron, cron, cron, quick, quick];
test('B12：/cron 空状态三句、设置弹层安全卡两行显示中文（前后空白留着）', async () => {
 const {translateCases}=await phrasesNative;
 const cases=B12.flatMap(([en,zh],i)=>[{value:en,html:places[i],expected:zh},{value:'\n  '+en+'\n',html:places[i],expected:'\n  '+zh+'\n'}]);
 const rows=await translateCases(cases);
 for(const [i,row] of rows.entries())assert.equal(row.text,cases[i].expected,cases[i].value);
});
test('B12：用户 / 助手正文、代码里写着同样的英文时原样保留', async () => {
 const {translateCases}=await phrasesNative;
 const cases=B12.flatMap(([value])=>['<div class="chat-group user"><div class="chat-bubble"><div class="chat-text"></div></div></div>','<div class="chat-group assistant"><div class="chat-bubble"><div class="chat-text"></div></div></div>','<pre><code></code></pre>'].map(html=>({value,html})));
 const rows=await translateCases(cases);
 for(const [i,row] of rows.entries())assert.equal(row.text,cases[i].value);
});
test('B12 反例：临时精确删除正式构建的五条词典记录，五句仍为英文', async () => {
 const {translateCases}=await phrasesNative;
 const cases=B12.map(([value],i)=>({value,html:places[i]}));
 const rows=await translateCases(cases,{negativePairs:B12});
 for(const [i,row] of rows.entries())assert.equal(row.text,cases[i].value);
});
