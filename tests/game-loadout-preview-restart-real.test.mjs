import assert from 'node:assert/strict';
import {test} from 'node:test';
import {bootControlUi} from './helpers/control-ui-native.mjs';
import {playwright} from '../tools/study-desk/harness.mjs';

test('商店结算动画预览：重播替换旧效果，离开后不再播放', async t => {
  const browser = await playwright()[process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium'].launch({headless: true});
  t.after(() => browser.close());
  for (const width of [390, 820]) {
    await t.test(`${width}px 商店真视图`, async () => {
      const context = await browser.newContext({viewport: {width, height: 720}});
      try {
        const page = await context.newPage();
        await page.route('**/*', route => route.abort());
        await page.route('http://game-fixture.test/', route => route.fulfill({contentType: 'text/html', body: '<!doctype html>'}));
        await page.goto('http://game-fixture.test/');
        // The production gameshop mount produces the whole view; only the desk shell and
        // the read responses/audio and particle sinks are isolated here.
        await page.setContent('<html data-theme-mode="light" data-laolao-mode="learning"><body><main id="pinkie-study-desk"><section id="shop"></section></main></body></html>');

        await page.evaluate(() => {
          // Keep the synthetic desk host via the native coexistence guard.
          // This inert marker is not a script request; the game views boot natively.
          const hostMarker = document.createElement('script');
          hostMarker.type = 'application/json';
          hostMarker.setAttribute('src', '/laolao-study-desk.js');
          document.head.append(hostMarker);
          window.fixture = {views: {}, sounds: [], bursts: [], calls: []};
          const f = window.fixture;
          window.__pinkieStudyDesk = {
            motion: {reduced: false},
            registerView(id, view) { f.views[id] = view; },
            go() { document.querySelector('#shop').remove(); },
          };
          window.__pinkieGame = {
            cache: {itemNames: {}},
            call(method) {
              f.calls.push(method);
              if (method !== 'shop.catalog') throw new Error('Unexpected write or read');
              return {refreshAt: '2026-12-20T00:00:00Z', shelves: {permanent: [
                {kind:'result', itemId:'result:ribbon', name:'缎带', owned:true},
                {kind:'result', itemId:'result:popup', name:'翻页', owned:true},
              ]}};
            },
            refresh: () => ({}), forms: () => [], manifest: () => ({}),
          };
          window.__pinkieGameFx = {
            settings: () => ({tier:'normal'}),
            sfx(name) { f.sounds.push(name); },
            burst(name) { f.bursts.push(name); },
          };
        });
        await bootControlUi(page, () => window.__pinkieLoadout && window.__pinkieGameShop && window.fixture.views.gameshop);
        await page.evaluate(() => window.fixture.views.gameshop.mount(document.querySelector('#shop'), {}));
        const ribbon = page.locator('.pks-sku').filter({hasText: '缎带'});
        const popup = page.locator('.pks-sku').filter({hasText: '翻页'});
        const ribbonButton = ribbon.getByRole('button', {name:'试一下 缎带', exact:true});
        const popupButton = popup.getByRole('button', {name:'试一下 翻页', exact:true});
        await page.clock.install({time: new Date('2026-12-20T00:00:00Z')});
        await page.clock.pauseAt(new Date('2026-12-20T00:00:01Z'));
        const layers = (card) => card.locator('.pkl-res');
        const effects = () => page.evaluate(() => [...window.fixture.bursts]);
        await ribbonButton.focus();
        await page.keyboard.press('Enter');
        assert.equal(await layers(ribbon).count(), 1, 'ordinary single preview appears');
        await page.clock.runFor(180);
        await page.keyboard.press('Enter');
        assert.equal(await layers(ribbon).count(), 1, 'replay must replace the previous layer');
        await page.clock.runFor(210);
        assert.deepEqual(await effects(), [], 'the replaced preview must not emit a late particle burst');
        await page.clock.runFor(200);
        assert.deepEqual(await effects(), ['confetti'], 'the active ribbon preview still completes its effect');
        await popupButton.focus();
        await page.keyboard.press('Enter');
        assert.equal(await layers(ribbon).count(), 1, 'another card must not cancel the still-visible ribbon');
        assert.equal(await layers(popup).count(), 1);
        assert.equal(await popup.evaluate(el => {
          window.fixture.firstPopup = el.getAnimations().find(animation => animation.animationName === 'pkl-popup');
          return Boolean(window.fixture.firstPopup);
        }), true, 'the popup uses its real CSS animation');
        await page.clock.runFor(110);
        await page.keyboard.press('Enter');
        assert.equal(await layers(popup).count(), 1);
        assert.equal(await popup.evaluate(el => {
          const animation = el.getAnimations().find(a => a.animationName === 'pkl-popup');
          return Boolean(animation && animation !== window.fixture.firstPopup);
        }), true, 'a popup replay restarts its CSS animation');
        await page.clock.runFor(450);
        assert.deepEqual(await effects(), ['confetti', 'cards'], 'only the latest popup emits particles');
        await page.evaluate(() => { window.__pinkieStudyDesk.motion.reduced = true; });
        await page.keyboard.press('Enter');
        assert.equal(await layers(popup).count(), 0, 'reduced motion replays no effect');
        assert.equal(await popup.evaluate(el => el.classList.contains('pkl-popup')), false);
        await page.evaluate(() => { window.__pinkieStudyDesk.motion.reduced = false; });
        await page.keyboard.press('Enter');
        assert.equal(await layers(popup).count(), 1);
        await page.getByRole('button', {name:'返回', exact:true}).focus();
        await page.keyboard.press('Enter');
        assert.equal(await page.locator('#shop').count(), 0);
        await page.clock.runFor(3000);
        assert.deepEqual(await effects(), ['confetti', 'cards'], 'detached cards must not play delayed effects');
        assert.deepEqual(await page.evaluate(() => window.fixture.calls), ['shop.catalog']);
      } finally {
        await context.close();
      }
    });
  }
});
