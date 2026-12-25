import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {controlAssets,controlStyles} from '../../tools/study-desk/control-assets.mjs';
import {bootControlUi} from './control-ui-native.mjs';
import {launchRealBrowser} from '../visual/lib/real-harness.mjs';

export async function memoryFixture(t, records = [{id:'r1', text:'原文'}], options = {}) {
  let browser;
  t.after(async () => browser?.close());
  browser = await launchRealBrowser(process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium');
  const page = await browser.newPage({reducedMotion:'reduce', ...options});
  await page.route('**/*',route=>route.abort());
  await page.setContent('<!doctype html><style>*{box-sizing:border-box}body{margin:0}</style>');
  await bootControlUi(page, () => !!customElements.get('openclaw-memory-drawer'));
  await page.evaluate(records => {
    const pending = window.testMemoryRequests = [];
    const calls = window.testMemoryCalls = [];
    window.testMemoryOpen = (mode = 'chat') => {
      const drawer = document.createElement('openclaw-memory-drawer');
      drawer.mode = mode;
      drawer.sessionKey = `agent:${mode}:dashboard:fixture`;
      drawer.onClose = () => drawer.remove();
      drawer.request = (method, params) => {
        calls.push({method,params});
        if (method === 'pinkie.memory.list') return Promise.resolve({records});
        return new Promise((resolve,reject) => pending.push({method,params,resolve,reject}));
      };
      document.body.append(drawer);
    };
    window.testMemoryOpen();
  }, records);
  await page.locator('.laolao-memory-card').first().waitFor();
  assert.equal(await page.locator('openclaw-memory-drawer .laolao-memory-panel').count(),1);
  return page;
}

export async function assertNativeMemoryRegistration(head) {
  assert.doesNotMatch(head,/laolao-memory\.(?:css|js)\?/);
  const {root,entry}=await controlAssets();
  assert.match(fs.readFileSync(path.join(root,entry),'utf8'),/openclaw-memory-drawer/);
  await controlStyles('.laolao-memory-layer','.laolao-memory-panel');
}
