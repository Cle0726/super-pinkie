// Only the page shell and gateway are synthetic; boot the packaged Control UI.
import {bootControlUi} from './control-ui-native.mjs';
import {launchRealBrowser} from '../visual/lib/real-harness.mjs';

export async function withNativeWhiteboard(run, platform = 'Linux', observeScheduler = false) {
  const browser = await launchRealBrowser(process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium');
  try {
    const page = await browser.newPage({viewport: {width: 1100, height: 800}});
    await page.route('**/*', route => route.fulfill({contentType:'text/html', body:'<!doctype html><body></body>'}));
    await page.goto('http://whiteboard-fixture.test/chat?session=agent:thinking:fixture');
    await page.evaluate(({platform,observeScheduler}) => {
      Object.defineProperty(navigator, 'platform', {configurable:true, value:platform});
      if (observeScheduler) {
        // Tap only the named scheduler registration; forward every call to
        // the real frozen bridge (whose idle pacing may substitute timeouts).
        window.whiteboardPolls = [];
        const define=Object.defineProperty;
        Object.defineProperty=function(target,key,descriptor){
          if(target===window && key==='__pinkieQuiet' && descriptor.get){
            const original=descriptor.get.call(target), tapped=Object.create(original);
            define(tapped,'interval',{value(name,fn,ms){
              if(name==='whiteboard-entry') window.whiteboardPolls.push(ms);
              return original.interval(name,fn,ms);
            }});
            Object.defineProperty=define;
            return define(target,key,{...descriptor,get:()=>tapped});
          }
          return define(target,key,descriptor);
        };
      }
      window.__laolaoSidebar = {gwRequest: async (method) => method === 'pinkie.whiteboard.get'
        ? {ok:true, rev:1, gone:[], items:[{id:'one',kind:'note',text:'复习',color:'sun',by:'pinkie',x:48,y:60,w:90,h:72,rev:1},{id:'two',kind:'box',x:215,y:70,w:150,h:100,label:'分组',rev:1}]}
        : {ok:true, rev:1, applied:[]}};
    }, {platform,observeScheduler});
    await bootControlUi(page, () => typeof window.Pinkie?.whiteboard?.open === 'function');
    await page.locator('.pk-whiteboard-entry').click();
    await page.locator('.pk-whiteboard [data-kind=note]').waitFor();
    return await run(page);
  } finally { await browser.close(); }
}
