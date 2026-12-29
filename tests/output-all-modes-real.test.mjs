import assert from 'node:assert/strict';
import {test} from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import {installRealControlUi, launchRealBrowser, openRealScenePage, REPO_ROOT, startRealUiServer} from './visual/lib/real-harness.mjs';
import {ArtifactStore} from '../services/mode-architecture/artifacts.mjs';
import {pdf,word,pptx,xlsx} from './helpers/delivery-docs.mjs';

test('每个模式：实际聊天回复中的文件链接可打开，作品按当前模式收录', {timeout:300000}, async t => {
  const installed = installRealControlUi();
  let browser, server;
  try {
    server = await startRealUiServer({...installed,repoRoot:REPO_ROOT,ports:[0]});
    browser = await launchRealBrowser();
    const store = new ArtifactStore(path.join(installed.runDir,'works'));
    for (const mode of ['chat','project','thinking','learning','unrestricted','metre']) await t.test(mode, async () => {
      const scene = mode === 'metre' ? 'metre-board' : 'home-'+mode;
      const {page,context,pageErrors} = await openRealScenePage(browser,server.origin,scene,'day',{withHistory:true});
      try {
        page.setDefaultTimeout(8000);
        if (mode === 'metre') await page.evaluate(()=>window.__pinkieMetreBoard.close());
        assert.equal(await page.locator('html').getAttribute('data-laolao-mode'),mode);
        const key = new URL(page.url()).searchParams.get('session');
        const samples = {pdf:pdf(),docx:word(),pptx,xlsx,md:'# 本周汇总'};
        const files = Object.entries(samples).map(([ext,data])=>{
          const file = path.join(installed.runDir,mode+'-报告.'+ext);
          fs.writeFileSync(file,data);
          return file;
        });
        store.recordDelivery({files,sessionKey:key,runId:'run-'+mode});
        await page.exposeFunction('readWork',(method,p)=>{
          if (method === 'pinkie.artifacts.read') return store.read(p.id,p.v,p.offset);
          if (method === 'pinkie.artifacts.get') return store.get(p.id);
          if (method === 'pinkie.artifacts.list') return store.list(p);
          throw Error(method);
        });
        await page.evaluate(key=>{
          const sidebar=window.__laolaoSidebar, original=sidebar.gwRequest.bind(sidebar);
          sidebar.gwRequest=(m,p,...rest)=>m.startsWith('pinkie.artifacts.')?window.readWork(m,p):original(m,p,...rest);
          window.dispatchEvent(new CustomEvent('pinkie:gateway-event',{detail:{event:'chat',payload:{state:'final',sessionKey:key}}}));
        }, key);
        const checks = {pdf:'1 / 2',docx:'正文测试',pptx:'项目回顾',xlsx:'门店',md:'本周汇总'};
        for (const [ext,text] of Object.entries(checks)) {
          const title = mode+'-报告.'+ext;
          // 图片以外的交付文件是一行链接，不在聊天里铺封面；点名字打开正文。
          const link = page.locator('.pinkie-file-card.pinkie-link-file').getByRole('button',{name:title,exact:true});
          await link.scrollIntoViewIfNeeded();
          assert.equal(await page.locator('.pinkie-file-card.pinkie-link-file').count(),files.length);
          assert.equal(await page.locator('.pinkie-file-card .pinkie-cover').count(),0);
          assert.ok((await link.boundingBox()).height < 40);
          await link.click();
          await page.locator('.pinkie-doc-preview').getByText(text,{exact:true}).first().waitFor();
          const closeTab = page.locator('.pinkie-tab.is-current .pinkie-tab-close');
          if (await closeTab.count()) {
            await closeTab.click();
            await page.locator('html:not([data-work-active])').waitFor();
          } else {
            await page.keyboard.press('Escape');
          }
        }
        await page.evaluate(()=>window.PinkieArtifacts.open());
        for (const file of files) await page.locator('.pinkie-art-grid').getByText(path.basename(file),{exact:true}).waitFor();
        assert.deepEqual(pageErrors,[]);
      } finally { await context.close(); }
    });
  } finally {
    try { await browser?.close(); } finally { try { await server?.close(); } finally { installed.cleanup(); } }
  }
});
