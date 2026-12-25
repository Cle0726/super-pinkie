import assert from 'node:assert/strict';
import {controlStyles} from '../../tools/study-desk/control-assets.mjs';

// Synthetic fixtures supply their own shell. Load the complete native classic
// owner from the actual installed entry, including its responsive at-rules;
// including unrelated Core sheets here would hide independent-owner regressions.
export async function nativeClassicShellCss() {
  const css = await controlStyles('--laolao-classic-rail-width');
  const start = /html\[data-laolao-classic-shell=["']?1["']?\][^{}]*\{\s*--oc-assistant-reserve-right:\s*0px;\s*--laolao-classic-rail-width:\s*42px/.exec(css);
  const end = /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{[^{}]*\.laolao-classic-more::?after\s*\{\s*transition:\s*none;?\s*\}\s*\}/.exec(css);
  assert.ok(start && end && end.index > start.index, 'compiled classic shell owner bounds');
  return css.slice(start.index, end.index + end[0].length);
}

// Effective CSS supersedes the old owner's !important declarations. Exercise
// actual competing Product sheets + Core and the secondary tooltip's inline
// display:contents case, not just literals in a stylesheet.
export async function checkClassicControls() {
  const {launchRealBrowser} = await import('../visual/lib/real-harness.mjs');
  const browser = await launchRealBrowser(process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium');
  try {
    const page = await browser.newPage();
    await page.route('**/*', r => r.abort());
    await page.setContent(`<html data-laolao-classic-shell="1"><body>
      <aside class="sidebar"><div class="sidebar-brand"><div class="sidebar-brand__identity"><button class="laolao-mode-switcher"><span class="laolao-mode-button__label">项目</span></button></div><div class="sidebar-brand__actions"><openclaw-tooltip><button class="sidebar-search"></button></openclaw-tooltip></div></div>
      <div class="sidebar-shell__footer"><openclaw-tooltip data-laolao-footer-secondary="1" style="display:contents"><button>Secondary</button></openclaw-tooltip><button class="laolao-footer-more">更多</button></div></aside><div class="laolao-footer-overflow"></div></body></html>`);
    await page.addStyleTag({content:await nativeClassicShellCss()});
    const {fileURLToPath} = await import('node:url');
    await page.addStyleTag({path: fileURLToPath(new URL('../../ui/injections/laolao-membership.css', import.meta.url))});
    const state = await page.evaluate(() => {
      const style = selector => getComputedStyle(document.querySelector(selector));
      return [
        style('.sidebar-brand__identity').display, style('.sidebar-brand__identity').minWidth,
        style('.laolao-mode-switcher').flex, style('.laolao-mode-button__label').minWidth,
        style('.laolao-mode-button__label').textOverflow, style('.sidebar-brand__actions openclaw-tooltip').display,
        style('[data-laolao-footer-secondary] button').display, style('.laolao-footer-overflow').width,
        style('.laolao-footer-more').width,
      ];
    });
    assert.deepEqual(state,['flex','0px','1 1 126px','max-content','clip','none','none','190px','32px']);
  } finally { await browser.close(); }
}
