// Read the selected real Core package. These test-only owner slices preserve
// the original emitted functions and their lexical dependencies; only DOM,
// Monaco, clock and transport seams are supplied by each synthetic fixture.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
async function workbenchEntry(){
  const {controlAssets}=await import('../../tools/study-desk/control-assets.mjs');
  const {root,entry}=await controlAssets();return fs.readFileSync(path.join(root,entry),'utf8');
}
function only(source,pattern,label){const matches=[...source.matchAll(pattern)];assert.equal(matches.length,1,label);return matches[0];}
function codeOwner(source){
  const prefs=only(source,/function ([\w$]+)\(([\w$]+),[\w$]+=`pinkie\.wb\.`\)\{/g,'unique native code preferences');
  const icon=source.lastIndexOf('function ',prefs.index-1),start=source.lastIndexOf('function ',icon-1);
  const flags=only(source,/var ([\w$]+)=`__pinkieStartWorkbenchCode`,([\w$]+)=`__pinkieWorkbenchCode`,([\w$]+)=`__pinkieWorkbench`,[\w$]+=new WeakMap,[\w$]+=new WeakSet;/g,'native code loader scope');
  const rest=source.slice(flags.index);
  const fallback=only(rest.slice(0,6000),/function ([\w$]+)\([\w$]+,[\w$]+,[\w$]+=globalThis,[\w$]+=[\w$]+\)\{/g,'actual native provider fallback');
  const feature=only(rest.slice(0,6000),/var [\w$]+=\{createCodeEditorFeature:([\w$]+)\}/g,'actual native provider factory').at(1);
  const boot=rest.search(/var [\w$]+=[\w$]+\(\{install:\(\)=>[\w$]+\}\);function [\w$]+\(\)\{/);
  assert.ok(start>0&&flags.index>start&&boot>0&&boot<6000);
  assert.ok(source.slice(start,flags.index).includes('扫描完了：'));
  return {code:source.slice(start,flags.index+boot),fallback:fallback[1],feature};
}
function hostActivation(source){
  const marker=only(source,/window\.__pinkieWorkbenchCode===!0\?!0:window\.__pinkieStartWorkbenchCode\?\.\(\)/g,'real native host code activation');
  const start=source.lastIndexOf('function ',marker.index),end=source.indexOf('async function ',marker.index);
  const code=source.slice(start,end);
  const shape=/^function ([\w$]+)\(\)\{if\(!([\w$]+)\)\{let ([\w$]+)=window\.monaco,[\w$]+=\(\)=>!([\w$]+)\.disposed&&window\.__pinkieWorkbench===([\w$]+)&&window\.monaco===\3,[\w$]+=Promise\.resolve\(\)/.exec(code);
  assert.ok(shape&&code.endsWith('return '+shape[2]+'}'),'actual host activation body');
  const call=/\|\|([\w$]+)\(\b([\w$]+),([\w$]+)\):!1\)/.exec(code);
  assert.ok(call&&call[2]===shape[5]&&call[3]===shape[3]);
  return {code,name:shape[1],pending:shape[2],life:shape[4],api:shape[5],fallback:call[1]};
}
async function nativeCodeOwners(window,document){
  const source=await workbenchEntry(),owner=codeOwner(source),host=hostActivation(source);
  assert.equal(host.fallback,owner.fallback,'host calls the bundled actual provider factory');
  const globals={window,globalThis:window,document,navigator:{platform:'Linux'},setInterval:()=>1,clearInterval(){},setTimeout:()=>1,clearTimeout(){},CustomEvent,Event,console};
  globals[host.life]={disposed:false};globals[host.api]=window.__pinkieWorkbench;
  return vm.runInNewContext(owner.code+';let '+host.pending+';'+host.code+';({start:'+host.name+',createFeature:'+owner.feature+'})',globals);
}
function statusOwner(source){
  const start=only(source,/var [\w$]+=\{ERROR:8,WARNING:4\},[\w$]+=\[`enc`,`eol`,`indent`,`lang`,`lsp`,`ln`,`ai`,`pr`\];/g,'actual bundled status renderer');
  const marker=only(source,/([\w$]+)\.mountWorkbenchStatus!==([\w$]+)/g,'actual host status late-owner guard');
  const factory=marker[2];
  const factoryStart=source.indexOf('function '+factory+'(',start.index);
  const factoryEnd=source.indexOf('function ',factoryStart+10);
  assert.ok(factoryStart>start.index&&factoryEnd>factoryStart&&factoryEnd<marker.index);
  const before=source.slice(0,marker.index),wrapperStart=[...before.matchAll(/let ([\w$]+),([\w$]+)=!1;function ([\w$]+)\(\)\{let [\w$]+=window\.Pinkie,/g)].at(-1);
  assert.ok(wrapperStart,'native status owner scope');
  const wrapperEnd=source.indexOf('.observe(document.documentElement,{attributes:!0,attributeFilter:[`data-cle-live`]})',marker.index);
  const between=source.slice(wrapperStart.index,wrapperEnd);
  const tail=/function ([\w$]+)\(\)\{[\w$]+\(\)\?\.scheduleRender\(\)\}function ([\w$]+)\(\)\{[\w$]+\(\)\?\.render\(\)\}function ([\w$]+)\(\)\{[\w$]+\(\)\?\.fit\(\)\}function ([\w$]+)\(([\w$]+)\)\{[\w$]+\(\)\?\.flash\(\5\)\}/.exec(between);
  assert.ok(tail,'native status delegation methods');
  const wrapper=between.slice(0,tail.index+tail[0].length);
  const dep=/dom:\{el:([\w$]+),icon:([\w$]+)\},getState:\(\)=>([\w$]+),findTab:([\w$]+),getEditor:\(\)=>([\w$]+),isHeld:[\w$]+=>!!([\w$]+)\([\w$]+\),modeName:[\w$]+=>([\w$]+)\[[\w$]+\],langName:([\w$]+),absolutePath:([\w$]+),actions:\{openView:([\w$]+),togglePanel:([\w$]+),showQuick:([\w$]+),focusComposer:\(\)=>([\w$]+)\(\)\?\.focus\(\)\},extraStatusItems:\(\)=>([\w$]+)/.exec(wrapper);
  const root=/\.mountWorkbenchStatus\(([\w$]+),[\w$]+\)/.exec(wrapper);
  assert.ok(dep&&root,'actual native status context binding');
  return {code:source.slice(start.index,factoryEnd)+';'+wrapper,bindings:dep.slice(1),root:root[1],methods:{renderStatusSoon:tail[1],renderStatus:tail[2],fitStatus:tail[3],statusFlash:tail[4]}};
}
async function nativeStatusOwner(env){
  const {code,bindings,root,methods}=statusOwner(await workbenchEntry());
  const names=['el','icon','state','findTab','editor','heldOf','MODE_NAME','langName','absolute','openView','togglePanel','showQuick','composer','extraStatus'];
  const globals={window:env.window,document:env.document};
  for(const [i,name] of names.entries())Object.defineProperty(globals,bindings[i],{get:()=>env[name],configurable:true});
  globals[root]=env.status;
  return vm.runInNewContext(code+';({'+Object.entries(methods).map(([k,v])=>k+':'+v).join(',')+'})',globals);
}
module.exports={nativeCodeOwners,nativeStatusOwner};
