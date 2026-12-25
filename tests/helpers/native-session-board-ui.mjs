// Browser-only fixture adapter to the actual compiled sidebar controller.
// Feed the same synthetic data that the old renderer tests used; the native
// controller's Lit renderer creates all row/panel/Metre HTML and text.
export function nativeBoardController() {
  return document.createElement('openclaw-app-sidebar').sessionBoard.constructor;
}
export function renderNativeBoard(view, skin, now, cross = '') {
  const Controller = document.createElement('openclaw-app-sidebar').sessionBoard.constructor;
  const root = document.createElement('div');
  document.body.append(root);
  const mode = document.documentElement.getAttribute('data-laolao-mode');
  const win = Object.assign(new EventTarget(), {
    __pinkieMetreBoard:{isOpen:true,fill(slot,node){
      if(slot!=='all') throw new Error('unexpected slot '+slot);
      root.replaceChildren(node);
    }},
  });
  let calls=0;
  const controller = new Controller({
    win, doc:document, now:()=>now, requestUpdate:()=>{},
    getClient:()=>({request:async()=>{calls++;throw new Error('view renderer must not read gateway')}}),
    openSession:()=>{throw new Error('view renderer must not navigate')},
  });
  controller.view = {...{rows:[],recent:[],more:0,offline:false},...view};
  try {
    document.documentElement.setAttribute('data-laolao-mode',skin==='metre'?'metre':cross||'chat');
    let body,summary;
    if(skin==='metre'){
      controller.paintMetre();
      body=root.querySelector('.pk-sb-metre');summary=body.querySelector('.pk-sb-sum')?.textContent?.trim();
    } else {
      controller.panelOpen=true;controller.paintPanel();
      body=document.querySelector('.pk-sb-panel-host .pk-sb-body');
      summary=document.querySelector('.pk-sb-panel-host .pk-sb-sum')?.textContent?.trim();
    }
    if(!body) throw new Error('native board renderer did not mount');
    return {html:body.innerHTML,summary,calls,rows:[...body.querySelectorAll('.pk-sb-row')].map(el=>({
      key:el.dataset.sbKey,title:el.getAttribute('title'),text:el.querySelector('.pk-sb-title')?.textContent,
      doing:el.querySelector('.pk-sb-doing')?.textContent,doingTitle:el.querySelector('.pk-sb-doing')?.getAttribute('title'),time:el.querySelector('.pk-sb-time')?.textContent,
      offline:el.dataset.offline,lit:el.querySelector('.pk-sb-lamp')?.getAttribute('data-lit'),
    })),recent:body.querySelectorAll('.is-recent .pk-sb-row').length,
      imageCount:body.querySelectorAll('img').length,unsafeImages:body.querySelectorAll('img[onerror]').length,
      fold:body.querySelector('[data-sb-fold]')?.textContent?.trim()};
  } finally {
    controller.detach();root.remove();
    if(mode===null)document.documentElement.removeAttribute('data-laolao-mode');
    else document.documentElement.setAttribute('data-laolao-mode',mode);
  }
}
