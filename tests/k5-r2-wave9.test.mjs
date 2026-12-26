// R2 Wave 9 (real-browser QA round 3) regression tests.
// The advanced-settings tab bar still showed five English labels after Wave 7
// (Communications / Appearance / Automation / Infrastructure / AI & Agents),
// which made "Logs" wrap onto a second row at 1440×900.  These tests pin the
// five new exact-phrase entries plus all eleven tab labels, and keep the
// phrase table inside its line / !important budget.
import test, {before,after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {launchRealBrowser} from './visual/lib/real-harness.mjs';
import {openNativePhrases,localizeSamples} from './helpers/native-phrases.mjs';
import {fileURLToPath} from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

// Native entry with real button text nodes, including the Lit markers.
let browser;
before(async()=>{browser=await launchRealBrowser(process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium');});
after(async()=>browser?.close());
async function run(tabs){
  const page=await openNativePhrases(browser);
  try {
    return await localizeSamples(page,Object.keys(tabs).map(value=>({value,chain:[['button','']]})));
  }finally{await page.close();}
}

test('R2-W9：五个漏网的二级 Tab 译成简短中文', async () => {
  const tabs={Communications:'通信',Appearance:'外观',Automation:'自动化',Infrastructure:'基础','AI & Agents':'AI 代理'};
  assert.deepEqual(await run(tabs),Object.values(tabs));
});

test('R2-W9：全部 11 个高级设置 Tab 都是简短中文（Logs 不再落单折行）', async () => {
  const tabs = {
    Settings: '设置',
    General: '常规',
    Channels: '频道',
    Communications: '通信',
    Appearance: '外观',
    Automation: '自动化',
    Infrastructure: '基础',
    Worktrees: '工作树',
    'AI & Agents': 'AI 代理',
    Debug: '调试',
    Logs: '日志',
  };
  assert.equal(Object.keys(tabs).length, 11);
  assert.deepEqual(await run(tabs),Object.values(tabs));
  for (const chinese of Object.values(tabs)) {
    // A tab label must stay short enough to share one row at 1440×900.
    assert.ok(chinese.length <= 5, `${chinese} 太长，会把 Tab 栏挤到第二行`);
  }
});

test('R2-W9：产品不再携带旧词条表，保持 0 行、0 个 !important', () => {
  const retired='ui/injections/'+'laolao-phrases.js';
  assert.equal(fs.existsSync(path.join(ROOT,retired)),false);
  const health=JSON.parse(read('tools/health/baseline.json'));
  assert.equal(Object.hasOwn(health.injections,retired),false);
  for(const file of ['ui/injections/laolao-head.fragment.html','ui/injections/regions.json'])
    assert.equal(read(file).includes(path.basename(retired)),false);
});
