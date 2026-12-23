const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const {spawnSync} = require('node:child_process');
const root = path.join(__dirname, '..');
const read = p => fs.readFileSync(path.join(root,p), 'utf8');

test('standalone roundtable timer contract keeps live and hidden-page behavior and stops cleanly', () => {
  const timers = new Map();
  let serial = 0;
  const document = {hidden:false};
  const window = {};
  const ctx = {window,document,setTimeout(fn,delay){timers.set(++serial,{fn,delay});return serial;},
    clearTimeout(id){timers.delete(id);}};
  const source = read('ui/roundtable/assets/dom-watch.js');
  vm.runInNewContext(source,ctx);
  const api = window.Pinkie.domWatch;
  vm.runInNewContext(source,ctx);
  assert.equal(window.Pinkie.domWatch,api,'duplicate script yields');
  assert.equal(api.stats().createdObservers,0);
  let open = 0, visible = 0;
  const a = api.every(2000,()=>open++);
  const b = api.poll(()=>visible++,1500,{pauseWhenHidden:true});
  assert.equal(api.stats().timerCount,2);
  function tick(delay) {
    const next = [...timers].find(([,t])=>t.delay===delay);
    assert.ok(next);
    timers.delete(next[0]);next[1].fn();
  }
  tick(2000);tick(1500);
  assert.deepEqual([open,visible],[1,1]);
  document.hidden=true;tick(2000);tick(1500);
  assert.deepEqual([open,visible],[2,1]);
  document.hidden=false;tick(1500);
  assert.deepEqual([open,visible],[2,2]);
  a.stop();a.stop();b.stop();
  assert.equal(timers.size,0);
  assert.equal(api.stats().timerCount,0);
  const c = api.every(100,()=>{throw Error('fixture');});
  assert.throws(()=>tick(100),/fixture/);
  assert.equal(timers.size,1,'a thrown tick does not disconnect the next tick');
  c.stop();
  assert.equal(timers.size,0);
  const d=api.every(100,()=>d.stop());
  tick(100);assert.equal(timers.size,0,'stop within callback clears next tick');
});

test('party/roundtable routes and SVG generator have no injection path dependency', () => {
  for (const file of ['services/party/server.py','services/roundtable/server.py','tools/metre/cat-head-svg.cjs']) {
    assert.doesNotMatch(read(file), /ui\/injections\//,file);
  }
});

test('cat-head SVG produces the identical bytes without an injection tree or repository cwd', t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pinkie-cat-head-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  fs.mkdirSync(path.join(dir,'tools/metre'),{recursive:true});
  fs.mkdirSync(path.join(dir,'ui/assets'),{recursive:true});
  for(const name of ['cat-head-svg.cjs','cat-head-data.json']){
    fs.copyFileSync(path.join(root,'tools/metre',name),path.join(dir,'tools/metre',name));
  }
  const result=spawnSync(process.execPath,[path.join(dir,'tools/metre/cat-head-svg.cjs')],{cwd:os.tmpdir(),encoding:'utf8'});
  assert.equal(result.status,0,result.stderr);
  assert.match(result.stdout,/55 pixels/);
  assert.deepEqual(fs.readFileSync(path.join(dir,'ui/assets/laolao-mode-metre.svg')),
    fs.readFileSync(path.join(root,'ui/assets/laolao-mode-metre.svg')));
  assert.equal(fs.existsSync(path.join(dir,'ui/injections')),false);
});
