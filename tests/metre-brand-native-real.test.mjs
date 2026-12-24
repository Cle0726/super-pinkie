import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import {installRealControlUi,startRealUiServer,launchRealBrowser,openRealScenePage,assertRealPageLoaded} from './visual/lib/real-harness.mjs';

// Product logo asset is an independent approved geometry oracle.
const approved=fs.readFileSync(new URL('../ui/assets/metre-logo.svg',import.meta.url),'utf8');
const approvedPaths=[...approved.matchAll(/<path d="([^"]+)"/g)].map(m=>m[1]);

test('real installed Metre brand is native, retains approved mark, canvas, modal and focus contract in day/night',{timeout:120_000},async t=>{
  const installed=installRealControlUi();
  let server,browser;
  t.after(async()=>{await browser?.close();await server?.close();installed.cleanup();});
  server=await startRealUiServer({controlUiDir:installed.controlUiDir,runDir:installed.runDir});
  browser=await launchRealBrowser(process.env.PINKIE_IMAGE_UI_ENGINE||'chromium');
  for(const theme of ['day','night']) {
    const {page,context}=await openRealScenePage(browser,server.origin,'metre-board',theme);
    try {
      await assertRealPageLoaded(page);
      assert.equal(await page.locator('script[src*="laolao-metre-brand.js"]').count(),0);
      const row=await page.evaluate(async()=>{
        document.documentElement.setAttribute('data-pinkie-reduce-motion','');
        const api=window.__pinkieMetreBrand;
        const focus=document.querySelector('.pk-metre-nav--board');focus?.focus();
        const active=document.activeElement;
        const native=typeof api.dispose==='function';
        const mark=api.mark(),hidden=api.mark({title:''});
        const opened=api.open();
        const dlg=document.querySelector('#pk-metre-brand');
        const cv=dlg.querySelector('canvas');
        const raw=cv.getContext('2d').getImageData(0,0,cv.width,cv.height).data;
        const digest=await crypto.subtle.digest('SHA-256',raw);
        const sha=[...new Uint8Array(digest)].map(x=>x.toString(16).padStart(2,'0')).join('');
        const focusIn=document.activeElement===dlg;
        const attrs=[dlg.getAttribute('role'),dlg.getAttribute('aria-modal'),dlg.getAttribute('aria-label')];
        const dims=[cv.width,cv.height],nonempty=raw.some(v=>v!==0);
        api.close();
        return {native,mark,hidden,opened,focusIn,attrs,dims,sha,nonempty,closed:!api.isOpen,restored:document.activeElement===active};
      });
      assert.ok(row.native&&row.opened&&row.focusIn&&row.nonempty&&row.closed&&row.restored);
      assert.deepEqual(row.attrs,['dialog','true','关于 Metre']);
      assert.deepEqual([...row.mark.matchAll(/\bd="([^"]+)"/g)].map(m=>m[1]),approvedPaths);
      assert.match(row.mark,/aria-label="Metre"/);
      assert.match(row.hidden,/aria-hidden="true"/);
      console.log('Metre brand synthetic canvas',JSON.stringify({theme,sha:row.sha,dims:row.dims}));
    } finally {await context.close();}
  }
});
