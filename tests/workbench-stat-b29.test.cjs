// B29（backlog）：工作台 checkOpenFiles 每 2.5 秒问一次 pinkie.fs.stat；回包里没有 stats（旧网关、出错回 {} 或 {stats: null}）时
// 原来 `for (const s of stats)` 抛「stats is not iterable」。修法：laolao-workbench.js 里改成 `stats || []`，当作没有变化。
// 只把 checkOpenFiles 从源码里切出来放进 vm 跑（照 workbench-editor-lifecycle.test.cjs 的做法），假 rpc。
// 反例：把那一句换回原来的 `for (const s of stats) {`，同样的回包又会抛。
const test = require('node:test'), assert = require('node:assert/strict');
const {workbenchEntry,workbenchCore}=require('./helpers/native-workbench-theme.cjs');
let source;
test.before(async()=>{source=await workbenchEntry()});
function run(reply,transform=x=>x){
  const tab={path:'a.js',name:'a.js',kind:'text',mtimeMs:1,dirty:false};
  const reloaded=[];
  const api=workbenchCore(source,transform);
  const ctx={
    state:{tabs:[tab],visible:true,active:'a.js'},isDocumentHidden:()=>false,isNoticeHidden:()=>true,
    rpc:async method=>{assert.equal(method,'pinkie.fs.stat');return reply;},
    renderTabs(){},conflictNotice(){},statusFlash(){},reloadTab:async t=>reloaded.push(t.path),
  };
  return {go:()=>api.checkOpenFiles(ctx),reloaded,tab};
}
test('B29: checkOpenFiles treats a stat reply without stats as no change', async () => {
  for (const reply of [{}, {stats: null}, undefined]) {
    const r = run(reply);
    await assert.doesNotReject(r.go(), `回包 ${JSON.stringify(reply)} 不该抛`);
    assert.deepEqual(r.reloaded, []);
  }
});

test('B29: a normal stat reply still reloads a changed, clean tab and marks a missing one gone', async () => {
  const changed = run({stats: [{path: 'a.js', exists: true, mtimeMs: 2}]});
  await changed.go();
  assert.deepEqual(changed.reloaded, ['a.js']);
  const gone = run({stats: [{path: 'a.js', exists: false}]});
  await gone.go();
  assert.equal(gone.tab.gone, true);
  assert.deepEqual(gone.reloaded, []);
});

test('B29 counter-example: the original loop throws "stats is not iterable" on the same reply', async () => {
  const revert=code=>{
    const anchor=/if\(Array\.isArray\(([\w$]+)\)\)for\(let [\w$]+ of \1\)/g;
    const matches=[...code.matchAll(anchor)].filter(m=>code.slice(Math.max(0,m.index-220),m.index).includes('pinkie.fs.stat'));
    assert.equal(matches.length,1,'exact actual stat array guard');
    const changed=code.replace(matches[0][0],matches[0][0].slice(matches[0][0].indexOf('for(')));
    assert.notEqual(changed,code,'反例没换上');
    return changed;
  };
  await assert.rejects(run({},revert).go(), /not iterable/);
});
