const {test} = require('node:test');
const assert = require('node:assert/strict');

for (const renderer of [null, 'SwiftShader software', 'Apple GPU']) {
  test(`8 GB keeps glass and animation with ${renderer || 'no WebGL'}`, async t => {
    const {metrePage} = await import('./helpers/metre-page.mjs');
    const p = await metrePage(t, () => !!window.__pinkieSurface, name => {
      Object.defineProperty(navigator, 'deviceMemory', {value: 8});
      document.documentElement.setAttribute('data-pinkie-lite', '1');
      const sheet = document.createElement('style');
      sheet.id = 'pinkie-lite';
      sheet.textContent = 'body { backdrop-filter: none !important }';
      document.head.append(sheet);
      const get = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function(kind, ...args) {
        if (kind !== 'webgl') return get.call(this, kind, ...args);
        return name && {RENDERER: 1, getExtension: () => null, getParameter: () => name};
      };
    }, renderer);
    assert.deepEqual(await p.evaluate(() => ({
      same: window.Pinkie.surface === window.__pinkieSurface,
      frozen: Object.isFrozen(window.__pinkieSurface),
      software: window.__pinkieSurface.software,
      lite: window.__pinkieSurface.lite,
      cached: !!document.querySelector('[data-pinkie-lite], #pinkie-lite'),
    })), {same: true, frozen: true, software: renderer !== 'Apple GPU', lite: false, cached: false});
  });
}
