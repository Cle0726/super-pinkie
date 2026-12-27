const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm');
const {workbenchEntry}=require('./helpers/native-workbench-theme.cjs');
let policy,bindings;
test.before(async()=>{
 const source=await workbenchEntry();
 const pattern=/([\w$]+)=new Set,([\w$]+)=([\w$]+)=>\1\.has\(\3\);function ([\w$]+)\(([\w$]+)\)\{\5\?\1\.add\(([\w$]+)\.mode\):\1\.delete\(\6\.mode\),([\w$]+)\(\),\5&&([\w$]+)\(\(\)=>\{\6\.visible&&[\w$]+\(\)&&\(\6\.active\?[\w$]+\?\.focus\(\):[\w$]+\.focus\(\)\)\},60\)\}/g;
 const matches=[...source.matchAll(pattern)];assert.equal(matches.length,1,'unique emitted per-window Workbench open policy');
 policy=matches[0][0];bindings=matches[0].slice(1);
});
function windowPolicy(){
 const [,enabled,,toggle,,stateId,sync,timer]=bindings;
 const state={mode:'unrestricted',visible:false};
 const ctx={state,[stateId]:state,[sync](){},[timer](){},store:{get(){return true},set(){throw Error('should not overwrite saved preferences')}}};
 vm.runInNewContext('var '+policy+';this.enabled='+enabled+';this.toggle='+toggle,ctx);return ctx;
}
test('native: a fresh window shows chat even when the previous editor preference was on',()=>{
 const a=windowPolicy();for(const mode of ['unrestricted','project','learning'])assert.equal(a.enabled(mode),false);
 a.toggle(true);assert.equal(a.enabled('unrestricted'),true);a.state.mode='project';assert.equal(a.enabled('project'),false);a.toggle(true);assert.equal(a.enabled('project'),true);assert.equal(windowPolicy().enabled('unrestricted'),false);a.toggle(false);assert.equal(a.enabled('project'),false);
});
