import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {controlStyles} from '../../tools/study-desk/control-assets.mjs';
import {bootControlUi} from './control-ui-native.mjs';
import {launchRealBrowser} from '../visual/lib/real-harness.mjs';

// Use the actual cascade and the native progress owner's response to the
// legacy motion writer. A CSS-only check would miss a doubled scale during FX.
export async function checkSplashPaint() {
  const browser = await launchRealBrowser(process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium');
  try {
    const page = await browser.newPage({reducedMotion: 'no-preference'});
    const url = 'http://splash-fixture.invalid/';
    const body = '<!doctype html><section class="laolao-splash" id="laolao-splash"><div role="progressbar" aria-valuenow="50"><div id="laolao-splash-fill" class="laolao-splash__progress-fill"></div></div></section>';
    await page.route('**/*', route => route.request().isNavigationRequest() && route.request().url() === url
      ? route.fulfill({contentType: 'text/html', body}) : route.abort());
    for (const name of ['codicon.css', 'codicon.ttf']) {
      await page.route(url + 'laolao-vendor-codicons/' + name + '*', route => route.fulfill({
        path: fileURLToPath(new URL('../../ui/injections/laolao-vendor-codicons/' + name, import.meta.url)),
      }));
    }
    await page.goto(url);
    // Keep this intentionally static host instead of letting the startup
    // controller remove it. The FX ownership registry still installs normally.
    await bootControlUi(page, () => typeof window.PinkieSplashFx?.play === 'function');
    const details = await page.evaluate(async () => {
      const host = document.querySelector('#laolao-splash');
      const fill = host.querySelector('.laolao-splash__progress-fill');
      for (const anim of document.getAnimations()) { anim.pause(); anim.currentTime = 0; }
      const first = getComputedStyle(host, '::after');
      const initial = [first.animationName, first.animationDuration, first.animationDelay,
        first.filter, getComputedStyle(host).backgroundImage, getComputedStyle(fill).transform,
        getComputedStyle(fill).transitionProperty];
      fill.style.width = '170px';
      fill.style.transform = 'scaleX(.5)';
      host.classList.add('laolao-splash--fx');
      const frame = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      await frame();
      for (const anim of document.getAnimations()) if (anim instanceof CSSTransition) anim.finish();
      const takeover = getComputedStyle(host, '::after');
      const fx = [getComputedStyle(host).backgroundColor, takeover.opacity, takeover.transitionProperty,
        takeover.transitionDuration, takeover.transitionTimingFunction, takeover.animationName];
      fill.style.transform = 'scaleX(.63)';
      fill.parentElement.setAttribute('aria-valuenow', '63');
      await frame();
      const width = fill.getBoundingClientRect().width;
      const transform = getComputedStyle(fill).transform;
      host.classList.remove('laolao-splash--fx');
      await frame();
      return {initial, fx, width, transform, restored: fill.style.transform};
    });
    assert.deepEqual(details.initial.slice(0, 3), ['laolao-splash-focus', '0.9s', '0.7s']);
    assert.match(details.initial[3], /blur\(18px\)/);
    assert.match(details.initial[4], /\/laolao-splash\.png["']?\)/);
    assert.match(details.initial[5], /matrix\(0\.08, 0, 0, 1, 0, 0\)/);
    assert.doesNotMatch(details.initial[6], /width|all/);
    assert.equal(details.fx[0], 'rgba(0, 0, 0, 0)');
    assert.equal(details.fx[1], '0');
    assert.deepEqual(details.fx.slice(2), ['opacity', '0.22s', 'linear', 'laolao-splash-focus']);
    assert.equal(details.width, 170);
    assert.equal(details.transform, 'none');
    assert.equal(details.restored, 'scaleX(0.63)');
    const css = await controlStyles('.laolao-splash--fx');
    assert.doesNotMatch(css, /\.laolao-splash[^{}]*is-art-ready/);
  } finally {
    await browser.close();
  }
}
