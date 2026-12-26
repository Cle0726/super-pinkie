import {metreEngineCss} from './helpers/native-metre-engine.mjs';
import {metreKeysCss} from './helpers/metre-native-style-subsets.mjs';
import {bootMetrePermFixture,nativePermCss,permFixtureOrigin} from './helpers/native-perm-fixture.mjs';
import {test, before, after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {launchRealBrowser} from './visual/lib/real-harness.mjs';
import {openBackstageHarness,openBackstagePage} from './helpers/metre-native-backstage.mjs';

const read = (name) => fs.readFileSync(new URL(`../ui/injections/${name}`, import.meta.url), 'utf8');
const engine = process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium';
let browser;
before(async () => { browser = await launchRealBrowser(engine); });
after(async () => { await browser?.close(); });

async function scene() {
  const page = await browser.newPage();
  await permFixtureOrigin(page,'<html data-laolao-mode="metre"><body><div class="chat-main"><openclaw-chat-pane></openclaw-chat-pane><div class="agent-chat__input"><div class="agent-chat__composer-actions"><button type="button" class="laolao-deep-think-btn">star</button></div><div class="agent-chat__composer-controls"><button class="pk-eng-chip">Metre</button></div></div></div></body></html>');
  await page.evaluate(() => {
    const pane = document.querySelector('openclaw-chat-pane');
    pane.state = {sessionKey: 'agent:metre:test', chatRunId: null, chatQueue: []};
    window.testCalls = []; window.testStar = 0; window.testActive = false;
    document.querySelector('.laolao-deep-think-btn').onclick = () => { window.testStar++; };
    window.__pinkieRunStatus = {get state() { return {key: 'agent:metre:test', status: {active: window.testActive}, conn: {online: true}, live: {active: false}}; }, refresh: async () => { window.testCalls.push('refresh'); if (window.finishOnRefresh) window.testActive = false; }};
    window.__laolaoSidebar = {gwRequest: async (method, params) => {
      window.testCalls.push(method);
      if (method === 'exec.approvals.get') return {hash: 'h1', file: {agents: {}}};
      if (method === 'exec.approvals.set') { window.testPermission = params.file.agents.metre; return {}; }
      if (method === 'pinkie.engines.status') return {enabled: false};
      return {};
    }};
  });
  return page;
}

test('more menu opens permissions and invokes the existing star action', async () => {
  const page = await scene();
  try {
    await bootMetrePermFixture(page,{staticComposer:true});
    // The compiled owner has an initial 600ms refresh; allow fixture boot to
    // settle before interacting with the intentionally static star shell.
    await page.waitForTimeout(700);
    await page.evaluate(() => { const star=document.querySelector('.agent-chat__composer-actions .laolao-deep-think-btn'); if(star){star.removeAttribute('data-native-deep-think');star.onclick=()=>{window.testStar++;};} });
    await page.evaluate(() => window.PinkieMetrePerm.refresh());
    await page.locator('.pk-perm-chip--stat').click();
    await page.locator('.pk-perm-pop--more .pk-perm-pop__item').first().click();
    await page.locator('.pk-perm-pop__acts button').first().click();
    await page.locator('.pk-perm-pop--menu [role=menuitemradio]').nth(1).click();
    await page.waitForFunction(() => window.testPermission != null);
    assert.deepEqual(await page.evaluate(() => window.testPermission), {security: 'allowlist', ask: 'on-miss'});
    await page.locator('.pk-perm-chip--stat').click();
    await page.locator('.pk-perm-pop--more .pk-perm-pop__item').nth(1).click();
    assert.equal(await page.evaluate(() => window.testStar), 1);
  } finally { await page.close(); }
});

test('status popup exposes all four states and sync reloads history',{timeout:90_000},async()=>{
  const harness=await openBackstageHarness({browser});
  let context;
  try{
    const native=await openBackstagePage(harness);const page=native.page;context=native.context;
    await page.evaluate(()=>{backstageFixture.active=true;window.dispatchEvent(new Event('pinkie:run-view'));});
    await page.locator('.pk-metre-backstage').click();
    assert.equal(await page.locator('.pk-bs__pop [data-seg]').count(),4);
    await page.locator('.pk-bs__sync').waitFor({timeout:5000});
    await page.evaluate(()=>{backstageFixture.calls.length=0;backstageFixture.finishOnRefresh=true;});
    await page.locator('.pk-bs__sync').click();
    await page.waitForFunction(()=>backstageFixture.calls.includes('chat.history'));
    assert.equal(await page.evaluate(()=>backstageFixture.active),false);
  }finally{try{await context?.close();}finally{await harness.close();}}
});
test('composer controls keep a fixed single row with a shrinkable model', async () => {
  const page = await browser.newPage({viewport: {width: 1280, height: 800}});
  try {
    await page.setContent(`<html data-laolao-mode="metre"><body><div class="chat-main"><div class="agent-chat__input" style="width:550px"><div class="agent-chat__composer-combobox"><textarea></textarea></div><div class="agent-chat__composer-controls"><span class="pinkie-baton"><button class="pinkie-baton__seg" data-short="A" aria-checked="true">Baton</button><button class="pinkie-baton__seg" data-short="B">Virtuoso</button></span><button class="pk-eng-chip"><span class="pk-eng-chip__name">Metre</span></button><div class="chat-composer-model-control chat-controls__model"><button class="chat-controls__inline-select-trigger"><span class="chat-controls__inline-select-label pinkie-trigger-label"><span class="pinkie-external-model-name">a-very-long-model-name-that-must-shrink-to-fit-the-available-width</span></span></button></div><button class="pinkie-effort-trigger">Prestissimo</button><details class="laolao-context-viewer"><summary>13%</summary></details><button class="pk-metre-backstage"><i></i></button><span class="pk-perm-chips"><button class="pk-eng-chip pk-perm-chip">...</button></span></div></div></div></body></html>`);
    for (const name of ['laolao-theme.css','laolao-metre-skin.css']) await page.addStyleTag({content: read(name)});
    await page.addStyleTag({content:await metreEngineCss()});
    await page.addStyleTag({content: await metreKeysCss()});
    await page.addStyleTag({content: await nativePermCss()});
    const measure = () => page.evaluate(() => ['.pinkie-baton', '.pk-eng-chip:not(.pk-perm-chip)', '.chat-composer-model-control', '.pinkie-effort-trigger', '.laolao-context-viewer', '.pk-metre-backstage', '.pk-perm-chips'].map((selector) => {const r = document.querySelector(selector).getBoundingClientRect(); return {x: r.x, y: r.y, w: r.width};}));
    for (const [width, composer] of [[1440, 850], [1280, 550], [820, 500]]) {
      await page.setViewportSize({width, height: 800});
      await page.locator('.agent-chat__input').evaluate((el, n) => { el.style.width = n + 'px'; }, composer);
      const selected = await page.locator('.pinkie-baton__seg').first().evaluate((el) => ({background: getComputedStyle(el).backgroundColor, color: getComputedStyle(el).color}));
      assert.notEqual(selected.background, 'rgba(0, 0, 0, 0)'); assert.notEqual(selected.background, selected.color);
      const snapshots = [];
      for (let i = 0; i < 3; i++) snapshots.push(await measure());
      assert.deepEqual(snapshots[0], snapshots[1]); assert.deepEqual(snapshots[1], snapshots[2]);
      const boxes = snapshots[0];
      assert.ok(boxes.every((box) => Math.abs(box.y - boxes[0].y) < 4), JSON.stringify({width, boxes}));
      assert.ok(boxes.every((box, i) => !i || box.x >= boxes[i - 1].x + boxes[i - 1].w - 1), JSON.stringify({width, boxes}));
      if (width === 1280) assert.ok(await page.locator('.pinkie-external-model-name').evaluate((el) => el.scrollWidth > el.clientWidth), 'long model is truncated');
      assert.equal(await page.locator('.pinkie-baton__seg').first().evaluate((el) => getComputedStyle(el).fontSize === '0px'), width === 820);
    }
  } finally { await page.close(); }
});
test('more menu opens the actual deep-think picker and can select a tier', async () => {
  const page = await scene();
  try {
    await page.evaluate(() => document.querySelector('.laolao-deep-think-btn').remove());
    await page.addScriptTag({content: read('laolao-deep-think.js')});
    await bootMetrePermFixture(page);
    await page.evaluate(() => window.PinkieMetrePerm.refresh());
    await page.locator('.pk-perm-chip--stat').click();
    await page.locator('.pk-perm-pop--more .pk-perm-pop__item').nth(1).click();
    assert.equal(await page.locator('.laolao-deep-think-menu [role=menuitemradio]').count(), 4);
    await page.locator('.laolao-deep-think-menu__item[data-tier="boost"]').click();
    await page.waitForFunction(() => document.querySelector('.laolao-deep-think-btn')?.dataset.tier === 'boost');
  } finally { await page.close(); }
});
