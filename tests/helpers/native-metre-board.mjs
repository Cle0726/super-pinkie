// Mount the packaged native Metre board in the synthetic test DOM through
// its actual app-sidebar subscription; the separate All Sessions controller
// is intentionally not mounted (the legacy fixture did not load it).
import {bootControlUi, mountControlStyles} from './control-ui-native.mjs';
import {controlAssets} from '../../tools/study-desk/control-assets.mjs';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
export async function boardEntry() {
  const {root,entry}=await controlAssets();
  return fs.readFileSync(path.join(root,entry),'utf8');
}

function mutateOnce(code, pattern, replacement) {
  const matches=[...code.matchAll(pattern)];
  assert.equal(matches.length,1,'unique compiled board mutation: '+pattern);
  const changed=code.replace(pattern,replacement);
  assert.notEqual(changed,code);
  return changed;
}

// Reproduce the existing negative controls at the actual compiled owner's
// call sites, not by intercepting or suppressing requests in the fixture.
export function mutateBoardEntry(code, mutate, mutateBoard) {
  if(mutateBoard) {
    assert.match(mutateBoard[0],/activeElement.*contenteditable/);
    return mutateOnce(code,/([\w$]+)\?\.matches\?\.\(`input, textarea, select, \[contenteditable="true"\]\x60\)/g,'false');
  }
  if(!mutate)return code;
  const [anchor]=mutate;
  if(anchor.includes('const params = memoryQuery ?')) {
    return mutateOnce(code,/([\w$]+)\?\{sessionKey:([\w$]+),action:`search`,query:\1\}:\{sessionKey:\2,action:`list`\}/g,'false?{sessionKey:$2,action:`search`,query:$1}:{sessionKey:$2,action:`list`}');
  }
  const method=/rpc\('([^']+)'/.exec(anchor)?.[1];
  assert.ok(method,'recognize original mutation '+anchor);
  if(method==='pinkie.metre.memory'){
    return mutateOnce(code,/`pinkie\.metre\.memory`,(\{sessionKey:[\w$]+,\.\.\.[\w$]+\})/g,('`'+method+'_removed`,$1'));
  }
  if(method==='chat.abort'||method==='pinkie.engines.stop'){
    return mutateOnce(code,/`pinkie\.engines\.stop`:`chat\.abort`/g,match=>match.replace(method,method+'_removed'));
  }
  if(method==='pinkie.engines.say'){
    return mutateOnce(code,/`pinkie\.engines\.say`:`chat\.send`/g,match=>match.replace(method,method+'_removed'));
  }
  const token=new RegExp('`'+method.replaceAll('.','\\.')+'`','g');
  return mutateOnce(code,token,'`'+method+'_removed`');
}

export async function bootNativeBoard(tab,{hasData=true,mutate,mutateBoard,remount=false}={}) {
  await tab.evaluate(()=>localStorage.setItem('laolao:active-mode','metre'));
  if(mutate||mutateBoard||remount){
    const {entry}=await controlAssets();
    await mountControlStyles(tab,undefined,{inlineStyles:true});
    if(!await tab.evaluate(()=>!!window.Pinkie?.domWatch))await tab.addScriptTag({path:fileURLToPath(new URL('../../ui/injections/laolao-dom-watch.js',import.meta.url))});
    const url=new URL(entry,tab.url()).href;
    let code=mutateBoardEntry(await boardEntry(),mutate,mutateBoard);
    if(remount){
      const install=[...code.matchAll(/function ([\w$]+)\(([\w$]+)=globalThis\)\{let [\w$]+=\2\.document;if\(![\w$]+\|\|\2\.__pinkieMetreBoard\)return null;/g)];
      assert.equal(install.length,1,"actual native board installer");
      code+="\n;window.__testInstallNativeBoard="+install[0][1]+";";
    }
    await tab.route(url,route=>route.fulfill({contentType:'application/javascript; charset=utf-8',body:code}));
    await tab.addScriptTag({type:'module',url});
    await tab.waitForFunction(()=>!!window.__pinkieMetreBoard&&!!customElements.get('openclaw-app-sidebar'));
  }else await bootControlUi(tab,()=>!!window.__pinkieMetreBoard&&!!customElements.get('openclaw-app-sidebar'),{inlineStyles:true});
  await tab.evaluate(()=>document.documentElement.dataset.laolaoMode='metre');
  if(hasData)await attachNativeBoardData(tab);
}

export async function attachNativeBoardData(tab) {
  await tab.evaluate(()=>{
    const sidebar=document.createElement('openclaw-app-sidebar');
    const discard=()=>()=>{};
    const connection = {client:{request:async(method,params)=>window.__laolaoSidebar.gwRequest(method,params)},connected:true};
    sidebar.context={gateway:{snapshot:connection,subscribe:discard,subscribeEvents:discard},sessions:{state:{result:null,agentId:null,loading:false},subscribe:discard,subscribeCreated:discard},agents:{subscribe:discard},agentSelection:{subscribe:discard}};
    // This fixture deliberately excludes the separate All Sessions controller
    // as did the legacy board-data-only fixture; the host/data are genuinely native.
    sidebar.sessionBoard.attach=()=>{};
    sidebar.sessionBoard.noteSessionsChanged=()=>{};
    sidebar.sessionBoard.handleConnection=()=>{};
    sidebar.startSubscriptions();
    window.__testNativeBoardSidebar=sidebar;
    if(!sidebar.metreBoardBoot || !window.__pinkieMetreBoardData)throw Error('compiled app-sidebar failed to start board-data boot');
  });
}

// The synthetic and isolated layout fixtures need only the original board
// stylesheet owner, preserving its position in the surrounding skin cascade.
export async function metreBoardCss() {
  const {controlStyles}=await import('../../tools/study-desk/control-assets.mjs');
  const css=await controlStyles('.pk-metre-board','.pk-mb-score__row');
  const start=[...css.matchAll(/html\[data-laolao-mode=["']?metre["']?\]\s*\{\s*--metre-v1\s*:/g)];
  const end=[...css.matchAll(/html:not\(\[data-laolao-mode=["']?metre["']?\]\)\s+\.pk-metre-board\s*,[^{}]*\.pk-metre-nav\s*\{\s*display:\s*none\s*;?\s*\}/g)];
  assert.equal(start.length,1,'native board palette owner');
  assert.equal(end.length,1,'native board final mode guard');
  assert.ok(end[0].index>start[0].index);
  return css.slice(start[0].index,end[0].index+end[0][0].length);
}

// Invoke the exact compiled host installer again, retaining the
// old hidden panel as in the original reinstall regression.
export async function remountNativeBoard(tab) {
  await tab.evaluate(()=>window.__testInstallNativeBoard());
  await tab.waitForFunction(()=>!!window.__pinkieMetreBoard);
}

// Stable semantic boundaries identify the actual compiled host, panel-data and
// subscription owners. Keep source-budget checks scoped to these owners,
// never an entire minified app containing unrelated timers or gateway calls.
export async function metreBoardSources() {
  const code=await boardEntry();
  function sliceBetween(start,end){
    const found=[...code.matchAll(start)];
    assert.equal(found.length,1,'unique owner beginning '+start);
    const tail=code.slice(found[0].index);
    const last=tail.search(end);
    assert.ok(last>0,'owner ending '+end);
    return tail.slice(0,last);
  }
  return {
    host:sliceBetween(/var [\w$]+=Object\.freeze\(\[\{id:`plan`,en:`Programme`,title:`节目单`/g,/var [\w$]+=`__pinkieMetreBoard`,[\w$]+=`__pinkieMetreBrand`/),
    panel:sliceBetween(/function [\w$]+\([\w$]+\)\{let [\w$]+=[\w$]+\.document,[\w$]+=\([\w$]+,[\w$]+=``,[\w$]+\)=>\{let [\w$]+=[\w$]+\.createElement\([\w$]+\);return [\w$]+\.className=[\w$]+,[\w$]+!==void 0&&\([\w$]+\.innerHTML=[\w$]+\),[\w$]+\},[\w$]+=`<svg class="pk-mb-rest"/g,/var [\w$]+=Object\.freeze\(\{snapshot:`metre.board.snapshot`/),
    data:sliceBetween(/var [\w$]+=`pinkie:metre-board-state`,/g,/var [\w$]+;function [\w$]+\([\w$]+\)\{[\w$]+=[\w$]+\}function [\w$]+\([\w$]+\)\{return [\w$]+\?\.\([\w$]+\)\?\?null\}/),
  };
}
