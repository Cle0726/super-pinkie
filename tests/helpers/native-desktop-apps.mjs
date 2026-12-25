import {launchRealBrowser} from '../visual/lib/real-harness.mjs';
import {bootControlUi} from './control-ui-native.mjs';

// The real compiled desktop app controller, with only local synthetic RPC
// replies and a fake native bridge. No host API can install/open/remove apps.
export async function withNativeDesktopApps(run, {latest = 2} = {}) {
  const browser = await launchRealBrowser(process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium');
  const origin = 'http://desktop-apps-fixture.invalid';
  let context;
  try {
    context = await browser.newContext({viewport: {width:820,height:840}, serviceWorkers:'block'});
    const page = await context.newPage(), pageErrors = [], external = [];
    page.on('pageerror', error => pageErrors.push(error.message));
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) external.push(url.origin);
      if (url.href === origin+'/' && route.request().isNavigationRequest()) {
        return route.fulfill({contentType:'text/html; charset=utf-8',body:'<!doctype html><html><body><div id="settings"></div><div id="actions"></div></body></html>'});
      }
      return route.abort();
    });
    await context.routeWebSocket('**/*', socket => {
      external.push('unexpected websocket');
      socket.close({code:1000,reason:'fixture has only synthetic RPCs'});
    });
    await page.goto(origin+'/');
    await page.evaluate(latest => {
      const qa = window.fixtureApp = {native:[],rpc:[],toasts:[],result:{ok:true},removed:false,icons:[]};
      window.webkit={messageHandlers:{pinkieNative:{postMessage(){throw Error('unexpected real bridge')}}}};
      window.pinkieNative=async message=>{qa.native.push(message);return qa.result;};
      window.__laolaoSidebar={gwRequest:async(method,params)=>{
        qa.rpc.push(method);
        if(method==='pinkie.apps.list')return{apps:qa.removed?[]:[{id:'a1',name:'单词小游戏',version:2,latest}]};
        if(method==='pinkie.apps.remove'){qa.removed=true;return{ok:true,removed:true};}
        if(method==='pinkie.apps.forArtifact')return{app:null};
        if(method==='pinkie.apps.needs')return{network:[],files:false};
        if(method==='pinkie.apps.install'){qa.icons.push(params.icon);return{ok:true,app:{id:'fake',name:params.name}};}
        return{};
      }};
      window.__laolaoToast=text=>qa.toasts.push(text);
    },latest);
    await bootControlUi(page,()=>!!window.Pinkie?.desktopApps?.mount&&window.Pinkie.desktopApps.hasNative());
    await page.evaluate(()=>{
      const qa=window.fixtureApp;qa.keys=new Set();
      const add=document.addEventListener.bind(document),remove=document.removeEventListener.bind(document);
      document.addEventListener=(type,fn,opts)=>{if(type==='keydown')qa.keys.add(fn);return add(type,fn,opts);};
      document.removeEventListener=(type,fn,opts)=>{if(type==='keydown')qa.keys.delete(fn);return remove(type,fn,opts);};
    });
    await run(page);
    const assert = (await import('node:assert/strict')).default;
    assert.deepEqual(pageErrors,[]);
    assert.deepEqual(external,[]);
  } finally {
    try { await context?.close(); } finally { await browser.close(); }
  }
}

export async function mountNativeDesktopAppsCard(page) {
  await page.evaluate(()=>window.dispatchEvent(new CustomEvent('pinkie:settings-ready',{detail:document.querySelector('#settings')})));
  await page.locator('#settings .pk-apps-row').waitFor();
}
