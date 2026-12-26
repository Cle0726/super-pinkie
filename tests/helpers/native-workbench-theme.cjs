// Read the actual verified compiled Workbench factory, not a copied theme.
// The emitted binding names are discovered from owner-local structural anchors.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
async function workbenchEntry() {
  const {controlAssets} = await import('../../tools/study-desk/control-assets.mjs');
  const {root,entry} = await controlAssets();
  return fs.readFileSync(path.join(root,entry),'utf8');
}
function owner(source) {
  const mark='"editorLineNumber.foreground":';
  const at=source.indexOf(mark);
  assert.ok(at>0 && source.indexOf(mark,at+mark.length)===-1,'unique live workbench theme');
  const prefix=/function ([\w$]+)\(([\w$]+)\)\{function [\w$]+\([\w$]+,[\w$]+\)\{let [\w$]+=document.createElement\(`span`\)/g;
  const starts=[...source.slice(0,at).matchAll(prefix)];
  const start=starts.at(-1);assert.ok(start,'compiled theme factory start');
  const end=/return\{applyTheme:[\w$]+,applyCardColors:[\w$]+,themeColors:[\w$]+\}\}/g;
  end.lastIndex=at;const finish=end.exec(source);
  assert.ok(finish&&finish.index>at&&finish.index-start.index<12000,'compiled theme factory end');
  const code=source.slice(start.index,finish.index+finish[0].length);
  return {code,name:start[1]};
}
const LINE=/"editorLineNumber\.foreground":([\w$]+)\(([\w$]+)\(([\w$]+)\.muted,\3\.text,\3\.bg,4\.6\)\),"editorLineNumber\.activeForeground":\1\(\2\(\3\.accent,\3\.text,[\w$]+\(\3\.bg,\3\.accent,\3\.dark\?\.06:\.05\),4\.6\)\),/g;
function revertLineNumbers(source){
  const matches=[...source.matchAll(LINE)];assert.equal(matches.length,1,'unique actual line-number contrast recipe');
  const [match,hex,,c]=matches[0];
  const changed=source.replace(match,`"editorLineNumber.foreground":${hex}(${c}.muted,.7),"editorLineNumber.activeForeground":${hex}(${c}.accent),`);
  assert.notEqual(changed,source);return changed;
}
function revertDiffColors(source){
 const rule=/"diffEditor\.(removedTextBackground|removedLineBackground)":([\w$]+)\.dark\?`#[0-9a-f]{8}`:`#[0-9a-f]{8}`/g;
 const matches=[...source.matchAll(rule)];assert.equal(matches.length,2,'two actual diff deletion colors');
 const line=[...source.matchAll(LINE)];assert.equal(line.length,1);
 const hex=line[0][1];
 return source.replace(rule,(_,prop,c)=>`"diffEditor.${prop}":${hex}(${c}.accent,${prop==='removedTextBackground'?'.22':'.09'})`);
}
function rgb(v){const h=v.replace(/^#/,'');return 'rgb('+[0,2,4].map(i=>parseInt(h.slice(i,i+2),16)).join(', ')+')';}
function themeColors(source,vars,transform=x=>x){
 const {code,name}=owner(source);
 let defined;const root={style:{getPropertyValue(){return ''},setProperty(){}},classList:{toggle(){}}};
 const doc={documentElement:{},createElement(){return {style:{},remove(){}}},body:{append(){}}};
 const ctx={document:doc,getComputedStyle(el){return el===doc.documentElement?{getPropertyValue:k=>vars[k]||''}:{color:rgb(el.style.color)}},window:{monaco:{editor:{defineTheme(_name,value){defined=value},setTheme(){}}}},root};
 // Execute the unmodified emitted factory with a tiny DOM color/Monaco seam.
 vm.runInNewContext(transform(code)+';'+name+'(root).applyTheme();',ctx);
 assert.ok(defined,'compiled native theme applied');
 return defined.colors;
}
module.exports={workbenchEntry,themeColors,revertLineNumbers,revertDiffColors};

// The emitted native core export table is also an exact owner boundary. Keep
// actual native functions in their original lexical scope; only expose their
// original public export names in the isolated test VM.
function workbenchCore(source, transform=x=>x, globals={}){
  const anchor='checkOpenFiles:()=>';
  const at=source.indexOf(anchor);
  assert.ok(at>0&&source.indexOf(anchor,at+anchor.length)===-1);
  const begin=source.lastIndexOf('var ',at),sep=source.indexOf('}),',at)+3;
  const header=source.slice(begin,sep);
  assert.match(header,/\{TEXT_FILE_SIZE_LIMIT:\(\)=>/);
  const bindings=[...header.matchAll(/([\w$]+):\(\)=>([\w$]+)/g)];
  assert.ok(bindings.some(m=>m[1]==='checkOpenFiles')&&bindings.some(m=>m[1]==='benchKey'));
  const after=source.slice(sep);
  const next=/var [\w$]+=Object\.freeze\(\{STORE_KEY:[\w$]+,PANEL_KEY:/;
  const end=after.search(next);
  assert.ok(end>0&&end<80000,'compiled native Workbench core and tab lifecycle owner');
  const code=after.slice(0,end);
  const tab=/Object\.defineProperty\([\w$]+,"tabLifecycle",\{value:([\w$]+),enumerable:!0,configurable:!0\}\)/;
  const tabBinding=code.match(tab)?.[1];assert.ok(tabBinding,'native tab lifecycle owner');
  const api=vm.runInNewContext('var '+transform(code)+';({'+bindings.map(m=>m[1]+':'+m[2]).join(',')+',tabLifecycle:'+tabBinding+'})',globals);
  return api;
}
module.exports.workbenchCore=workbenchCore;
