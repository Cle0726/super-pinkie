/* Shared by all five modes. Native streaming owns rendering and session routing. */
(() => {
  'use strict';
  // v4 keeps public commentary/tools and defaults chatShowThinking on.
  // Pinkie's process card owns thinking display; duplicate native boxes stay hidden.
  const version='laolao:public-progress:v4';
  let applied=false,scheduled=false;
  const seen=new WeakSet();
  function prepare(){
    scheduled=false;
    let migrated=applied;try{migrated=migrated||localStorage.getItem(version)==='1';}catch{}
    for(const pane of document.querySelectorAll('openclaw-chat-pane')){
      const state=pane.state;
      if(!state?.settings||typeof state.applySettings!=='function')continue;
      // UI alias only; never rewrite identity files or model messages. Keep the
      // native renderer in charge so names, composer and welcome stay in sync.
      if(/^agent:(main|project|thinking|learning|unrestricted):/.test(state.sessionKey||'') && /^(?:Assistant|助手|main|project|thinking|learning|unrestricted)$/i.test(state.assistantName||'')){
        state.assistantName='碧琪';state.requestUpdate?.();
      }
      if(!migrated){
        state.applySettings({...state.settings,chatShowThinking:true,chatShowToolCalls:true,chatPersistCommentary:true});
        applied=true;
      }
      if(!seen.has(pane)){
        seen.add(pane);pane.classList.add('pinkie-public-progress');
      }
    }
    if(applied&&!migrated)try{localStorage.setItem(version,'1');}catch{}
  }
  function schedule(){if(!scheduled){scheduled=true;requestAnimationFrame(prepare);}}
  // Poll instead of a subtree-wide MutationObserver: during streaming every
  // markdown chunk rebuilds the DOM, and each observer receives its own copy
  // of every mutation record (the GC "record avalanche" that froze the page).
  function start(){schedule();window.Pinkie?.domWatch?.poll(prepare,2000);}
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',start,{once:true});else start();
  window.addEventListener('laolao:modechange',schedule);
})();
