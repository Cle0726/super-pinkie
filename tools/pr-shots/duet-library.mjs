import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {stripTypeScriptTypes} from 'node:module';
import {ArtifactStore} from '../../services/mode-architecture/artifacts.mjs';
import {FileDeliveryTracker} from '../../services/mode-architecture/file-delivery.mjs';
import {shoot} from './duet-scenes.mjs';

// Run the real delivery filter before passing its result to the offline gallery.
function deliveryList() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pinkie-shot-library-'));
  try {
    const store = new ArtifactStore(path.join(root, 'works'));
    const ctx = {sessionKey:'agent:main:dashboard:example', runId:'turn1'};
    const supervisor = {boundContext:()=>({...ctx,ctx}), turns:new Map([[ctx.sessionKey,{startedAt:Date.now()-2000}]])};
    const tracker = new FileDeliveryTracker({homeDirectory:root, supervisor, onDelivery:r=>store.recordDelivery(r)});
    tracker.noteTurn({prompt:'整理订单，交付月报'},ctx);
    for (const title of ['运行记录.txt','月度报告.md']) {
      const file = path.join(root,title);
      fs.writeFileSync(file,'# 月度报告');
      tracker.afterTool({toolName:'write',params:{path:file}},ctx);
    }
    const content = '给你：[月度报告](' + path.join(root,'月度报告.md') + ')';
    tracker.writeResult(undefined,{message:{role:'assistant',stopReason:'stop',content}},ctx);
    const {items} = store.list({mode:'all'});
    assert.deepEqual(items.map(i=>i.title),['月度报告.md']);
    return items.map(i=>({...i,path:'C:/work/'+i.title}));
  } finally { fs.rmSync(root,{recursive:true,force:true}); }
}

const items = deliveryList();
const coreIndex = process.argv.indexOf('--core');
const core = coreIndex > 0 ? path.resolve(process.argv[coreIndex+1], 'ui/src/pages/chat') : '';
await shoot('library', async scene => {
  await scene('settings', () => {}, async (page,save) => {
    if (core) {
      await page.route('**/duet-library/*.ts', route => {
        const file = path.basename(new URL(route.request().url()).pathname);
        if (!/^artifact-[a-z-]+\.ts$/.test(file)) return route.abort();
        const body = stripTypeScriptTypes(fs.readFileSync(path.join(core,file),'utf8'));
        return route.fulfill({contentType:'text/javascript',body});
      });
      await page.evaluate(async items => {
        const {createArtifactLibraryView} = await import('/duet-library/artifact-library-view.ts');
        const {createArtifactHostContext} = await import('/duet-library/artifact-dialogs.ts');
        let empty = true;
        const request = async (method,params) => method === 'pinkie.artifacts.list'
          ? {ok:true,items:empty || params.kind === 'image' ? [] : items,cursor:null}
          : {ok:true,sessions:[{key:items[0].sessionKey,label:'整理订单'}]};
        const view = createArtifactLibraryView(createArtifactHostContext({win:window,doc:document,request}));
        const page = view.openLibrary();
        await new Promise(resolve => requestAnimationFrame(resolve));
        if (page.querySelector('.pinkie-art-empty')?.textContent !== '还没有作品') throw Error('作品库空状态不符');
        empty = false;
        view.openLibrary();
      },items);
    } else {
      await page.evaluate(items => {
        const sidebar = window.__laolaoSidebar, old = sidebar.gwRequest.bind(sidebar);
        sidebar.gwRequest = (m,...args) => m==='pinkie.artifacts.list'
          ? Promise.resolve({ok:true,items,cursor:null}) : old(m,...args);
        window.PinkieArtifacts.open();
      },items);
    }
    const library = page.locator('.pinkie-art-page');
    await library.locator('.pinkie-art-card__meta').first().waitFor();
    assert.ok((await library.innerText()).includes('月度报告'));
    assert.ok(!(await library.innerText()).includes('运行记录'));
    if (core) {
      assert.equal(await library.locator('.pinkie-art-note').count(),0);
      await library.locator('[data-kind="image"].pinkie-art-chip').click();
      await library.getByText('没有找到符合条件的作品',{exact:true}).waitFor();
      await library.locator('[data-kind="all"].pinkie-art-chip').click();
      await library.locator('.pinkie-art-card__title').first().waitFor();
    }
    await save('作品库 · 仅列交付的月报',library);
  });
});
