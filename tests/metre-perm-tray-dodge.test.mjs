import {metreEngineCss} from './helpers/native-metre-engine.mjs';
import {metreKeysCss} from './helpers/metre-native-style-subsets.mjs';
import {test, before, after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {launchRealBrowser} from './visual/lib/real-harness.mjs';

const read = (name) => fs.readFileSync(new URL(`../ui/injections/${name}`, import.meta.url), 'utf8');
const engine = process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium';
let browser;
before(async () => { browser = await launchRealBrowser(engine); });
after(async () => { await browser?.close(); });

for (const width of [320, 820, 1440]) {
  test(`more remains clickable beside the floating microphone and tray at ${width}px`, {timeout: 60_000}, async () => {
    const page = await browser.newPage({viewport: {width, height: 720}});
    try {
      const box = Math.min(780, width - 40);
      await page.setContent(`<html data-laolao-mode="metre"><body><div class="chat-main"><openclaw-chat-pane></openclaw-chat-pane><div class="agent-chat__input" style="width:${box}px"><div class="agent-chat__composer-combobox"><textarea></textarea></div><div class="agent-chat__composer-actions"><button class="pinkie-tray-btn">tray</button><button class="chat-send-btn">mic</button></div><div class="agent-chat__composer-controls"><span class="pinkie-baton"><button class="pinkie-baton__seg" data-short="A" aria-checked="true">Baton</button><button class="pinkie-baton__seg" data-short="B">Virtuoso</button></span><button class="pk-eng-chip">Metre</button><div class="chat-composer-model-control chat-controls__model"><button class="chat-controls__inline-select-trigger"><span class="chat-controls__inline-select-label pinkie-trigger-label"><span class="pinkie-external-model-name">a-long-model-name-to-ellipsis</span></span></button></div><button class="pinkie-effort-trigger">Prestissimo</button><details class="laolao-context-viewer"><summary>13%</summary></details><button class="pk-metre-backstage"><i></i></button></div></div></div></body></html>`);
      for (const css of ['laolao-theme.css','laolao-metre-skin.css']) await page.addStyleTag({content: read(css)});
      await page.addStyleTag({content:await metreEngineCss()});
      await page.addStyleTag({content: await metreKeysCss()});
      await page.addStyleTag({content: read('laolao-metre-perm.css')});
      await page.evaluate(() => { document.querySelector('openclaw-chat-pane').state = {sessionKey: 'agent:metre:test'}; window.__laolaoSidebar = {gwRequest: async () => ({})}; });
      await page.addScriptTag({content: read('laolao-metre-perm.js')});
      await page.evaluate(() => window.PinkieMetrePerm.refresh());
      const more = page.locator('.pk-perm-chip--stat');
      const info = await more.evaluate((el) => { const r = el.getBoundingClientRect(), top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return {x: r.x, y: r.y, right: r.right, width: r.width, hit: !!top && (top === el || el.contains(top))}; });
      assert.ok(info.width > 0 && info.x >= 0 && info.right <= width && info.hit, JSON.stringify(info));
      await more.click({timeout: 15_000});
      assert.equal(await page.locator('.pk-perm-pop--more [role=menuitem]').count(), 2);
    } finally { await page.close(); }
  });
}
