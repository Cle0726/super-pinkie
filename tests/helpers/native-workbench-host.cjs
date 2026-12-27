// Exercise exact emitted Workbench host wrappers and disposal/diagnostics seams.
// Discover local minifier bindings from unique owner-local semantic anchors;
// inject the same test collaborators, never reimplement production logic.
const assert=require('node:assert/strict');
const vm=require('node:vm');
const {workbenchEntry,workbenchCore}=require('./native-workbench-theme.cjs');
let source,native;
async function loadWorkbenchHost(){source=await workbenchEntry();native=workbenchCore(source);}
function unique(regex, text=source) {
  const matches=[...text.matchAll(regex)];
  assert.equal(matches.length,1,'one actual native Workbench anchor: '+regex.source);
  return matches[0];
}
const id='[\\w$]+';
function hostWrappers(ctx) {
  const global={window:{Pinkie:ctx.Pinkie||{workbench:{}}}};
  function bind(name,field){
    if(!Object.hasOwn(global,name))Object.defineProperty(global,name,{get:()=>ctx[field],configurable:true});
  }
  const select=unique(new RegExp('('+id+')=('+id+')=>\\{let ('+id+')=window\\.Pinkie\\?\\.workbench\\?\\.tabLifecycle\\?\\.\\[\\2\\];return typeof \\3==`function`\\?\\3:('+id+')\\[\\2\\]\\}','g'));
  global[select[4]]=native.tabLifecycle;
  const method=select[1].replace(/[$]/g,'\\$');
  const captures=[select[0]];
  const exports={};
  // openFile and openDiffTab wrappers pass exact live state, activate and
  // disposal handles. The pin wrapper also owns the post-pin render.
  for(const [name,pattern] of [
    ['openFile',`async function (${id})\\((${id}),(?:${id})=\\{\\}\\)\\{return ${method}\\(\`openFile\`\\)\\(\\{state:(${id}),activate:(${id}),disposeTab:(${id})\\},\\2,${id}\\)\\}`],
    ['openDiffTab',`function (${id})\\((${id})\\)\\{return ${method}\\(\`openDiffTab\`\\)\\(\\{state:(${id}),activate:(${id}),disposeTab:(${id})\\},\\2\\)\\}`],
  ]) {
    const m=unique(new RegExp(pattern,'g'));captures.push(m[0]);exports[name]=m[1];
    bind(m[3],'state');bind(m[4],'activate');bind(m[5],'disposeTab');
  }
  const pin=unique(new RegExp(`(${id})=(${id})=>\\{${method}\\(\`pinTab\`\\)\\((${id}),\\2\\)&&(${id})\\(\\)\\}`,'g'));
  captures.push('var '+pin[0]);exports.pinTab=pin[1];bind(pin[3],'state');bind(pin[4],'renderTabs');
  // Preserve all context object keys and pass live handles, including a late
  // editor/diffEditor. Names are discovered from the exact compiled wrapper.
  for(const name of ['closeTab','closeAllTabs']) {
    const m=unique(new RegExp(`(${id})=([^=,;]+(?:,(${id})\\))?)=>${method}\\(\`${name}\`\\)\\(\\{([^}]+(?:\\{[^}]+\\}[^}]*)?)\\},[^)]*\\)`,'g'));
    captures.push('var '+m[0]);exports[name]=m[1];
    for(const p of m[0].matchAll(new RegExp(`(\\w+):(${id})`,'g')))if(p[1]!=='persistTabs')bind(p[2],p[1]);
  }
  for(const name of ['persistTabs','restoreTabs']) {
    const m=unique(new RegExp(`(${id})=\\(\\)=>${method}\\(\`${name}\`\\)\\((${id}),(${id})(?:,(${id}))?\\)`,'g'));
    captures.push('var '+m[0]);exports[name]=m[1];bind(m[2],'store');bind(m[3],'state');if(m[4])bind(m[4],'activate');
  }
  const overflow=unique(new RegExp(`(${id})=\\(\\)=>\\{let (${id})=window\\.Pinkie\\?\\.workbench\\?\\.tabLifecycle\\?\\.updateTabsOverflow;return\\(typeof \\2==\`function\`\\?\\2:(${id})\\)\\((${id}),(${id})\\)\\}`,'g'));
  captures.push('var '+overflow[0]);exports.updateTabsOverflow=overflow[1];global[overflow[3]]=native.updateTabsOverflow;bind(overflow[4],'tabsList');bind(overflow[5],'tabsMore');
  const script='var '+captures.join(';')+';({'+Object.entries(exports).map(([k,v])=>k+':'+v).join(',')+'})';
  return vm.runInNewContext(script,global);
}
function nativeDispose(ctx) {
  const m=unique(new RegExp(`function (${id})\\((${id})\\)\\{\\2.kind===\`diff\`&&\\2.original&&(${id})\\?\\.getModel\\(\\)\\?\\.original===\\2.original&&\\3.setModel\\(null\\),\\2.kind===\`diff\`\\?\\(\\2.original\\?\\.dispose\\(\\),\\2.modifiedOwned&&\\2.modified\\?\\.dispose\\(\\)\\):\\2.model&&\\((${id})\\(\`close\`,\\2\\),\\2.model.dispose\\(\\)\\)\\}`,'g'));
  const global={[m[4]]:()=>{}};
  Object.defineProperty(global,m[3],{get:()=>ctx.diffEditor});
  return vm.runInNewContext(m[0]+';'+m[1],global);
}
function nativeSnapshot(ctx) {
  const mark='window.monaco?.editor.getModelMarkers({})';
  const at=source.indexOf(mark);assert.ok(at>0&&source.indexOf(mark,at+mark.length)===-1);
  const begin=source.lastIndexOf('function ',at),end=source.indexOf('function ',at);
  const code=source.slice(begin,end);
  const first=code.match(new RegExp(`^function (${id})\\((${id})\\)\\{let ${id}=(${id})\\.visible&&\\2===(${id})\\(\\)`));
  const find=code.match(new RegExp(`let ${id}=(${id})\\(${id}\\.active\\),${id}=`));
  const editor=code.match(new RegExp(`&&(${id})\\?\\.getModel\\(\\)===`));
  const terminal=code.match(new RegExp(`\\.terminals=(${id})\\.snapshot\\(`));
  assert.ok(first&&find&&editor&&terminal,'actual context snapshot bindings');
  const global={window:ctx.window,[first[3]]:ctx.state,[first[4]]:ctx.sessionKey,[find[1]]:ctx.findTab,[editor[1]]:ctx.editor,[terminal[1]]:ctx.terminalContext};
  return vm.runInNewContext(code+';'+first[1],global);
}
module.exports={loadWorkbenchHost,hostWrappers,nativeDispose,nativeSnapshot};
