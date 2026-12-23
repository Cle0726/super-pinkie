import assert from 'node:assert/strict';
import test from 'node:test';
import {installRealControlUi, launchRealBrowser, openRealScenePage, startRealUiServer} from './visual/lib/real-harness.mjs';

test('context ring restores focus only when its panel owns Escape', {timeout:120_000}, async t => {
  const ui = installRealControlUi();
  let browser, server;
  t.after(async () => {
    try { await browser?.close(); } finally { try { await server?.close(); } finally { ui.cleanup(); } }
  });
  server = await startRealUiServer({controlUiDir:ui.controlUiDir,runDir:ui.runDir});
  browser = await launchRealBrowser();
  for (const [width,theme] of [[390,'day'],[820,'night']]) {
    await t.test(`${width}px ${theme}`,async () => {
      const {context,page,pageErrors} = await openRealScenePage(browser,server.origin,'sidebar-expanded',theme,{deviceScaleFactor:1.25});
      try {
        await page.setViewportSize({width,height:900});
        const ring = page.locator('.laolao-context-viewer > summary');
        const panel = page.getByRole('dialog',{name:'上下文',exact:true});
        const draft = page.locator('.agent-chat__composer-combobox textarea').first();
        const focused = l => l.evaluate(el=>el===document.activeElement);
        async function open() {
          await ring.focus();
          await page.keyboard.press('Enter');
          await panel.waitFor();
          await page.waitForFunction(() => document.querySelector('.laolao-context-viewer[open]')?.__lcvPanel?.parentElement === document.body);
        }
        await draft.fill('合成草稿');
        await open();
        for (let i=0;i<24 && !(await focused(draft));i++) await page.keyboard.press('Shift+Tab');
        assert.equal(await focused(draft),true,'keyboard can move from the ring to the draft');
        assert.equal(await panel.isVisible(),true,'the passive context panel was still open');
        await page.keyboard.press('Escape');
        assert.equal(await focused(draft),true,'Escape from the draft must not steal its focus');
        assert.equal(await draft.inputValue(),'合成草稿');
        await panel.waitFor({state:'hidden'});

        const beforeDock = await ring.evaluate(summary => {
          summary.click();
          const card = summary.parentElement.__lcvPanel;
          const button = card.querySelector('.laolao-context-viewer__compact');
          if (card.parentElement === document.body) throw new Error('already docked');
          button.focus();
          return document.activeElement === button;
        });
        assert.equal(beforeDock, true, 'the original nested button takes focus before dock');
        await page.waitForFunction(() => document.querySelector('.laolao-context-viewer[open]')?.__lcvPanel?.parentElement === document.body);
        const panelButton=panel.getByRole('button',{name:'现在整理上下文'});
        // Only move focus. Do not click or activate the actual compaction action.
        assert.equal(await focused(panelButton), true, 'moving the live button into body must retain focus');
        const swallowed=await panelButton.evaluate(node => !node.dispatchEvent(new KeyboardEvent('keydown',
          {key:'Escape',bubbles:true,cancelable:true,isComposing:true})));
        assert.equal(swallowed,false);
        assert.equal(await panel.isVisible(),true,'IME Escape must not close the panel');
        await page.keyboard.press('Escape');
        await panel.waitFor({state:'hidden'});
        assert.equal(await focused(ring),true,'Escape from the owned floating panel returns to the ring');
        assert.deepEqual([...pageErrors],[]);
      } finally { await context.close(); }
    });
  }
});
