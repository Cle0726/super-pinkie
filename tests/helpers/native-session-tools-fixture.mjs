// Mount the actual packaged Session Tools boot on an otherwise isolated composer.
// The fixture stands in for a ready chat pane, not an incomplete custom element.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {controlAssets} from '../../tools/study-desk/control-assets.mjs';
import {turnOffMonthlyRecap} from './monthly-recap-off.mjs';

export async function aliasNativeSessionPanes(page) {
  await page.evaluate(() => {
    const alias = value => typeof value === 'string' ? value.replace(/\bopenclaw-chat-pane\b/g, '[data-test-pane]') : value;
    for (const [proto, names] of [
      [Document.prototype, ['querySelector', 'querySelectorAll']],
      [Element.prototype, ['querySelector', 'querySelectorAll', 'closest', 'matches']],
    ]) {
      for (const name of names) {
        const original = proto[name];
        proto[name] = function(selector) { return original.call(this, alias(selector)); };
      }
    }
  });
}

export async function bootNativeSessionTools(page, {startupHome = false, recap = false} = {}) {
  const {root, entry} = await controlAssets();
  if (!recap) await turnOffMonthlyRecap(page);
  const origin = new URL(page.url()).origin;
  await page.route(origin + '/assets/**', route => route.fulfill({
    path: path.join(root, 'assets', path.basename(new URL(route.request().url()).pathname)),
  }));
  // Full boot also reads the two harmless statistics files and preloads the
  // Product's mode images. Serve only these exact fixture-owned resources.
  for (const file of ['laolao-stats.json','laolao-quota.json']) {
    await page.route(origin + '/' + file + '*', route => route.fulfill({contentType:'application/json', body:'{}'}));
  }
  const assets = fileURLToPath(new URL('../../ui/assets/', import.meta.url));
  for (const mode of ['chat','project','thinking','learning','unrestricted']) {
    for (const file of [
      'laolao-mode-transition-' + mode + '.png',
      'laolao-mode-' + mode + '-hd.png',
      'laolao-wallpaper' + (mode === 'chat' ? '' : '-' + mode) + '.png',
    ]) await page.route(origin + '/' + file + '*', route => route.fulfill({path:path.join(assets,file)}));
  }
  await page.routeWebSocket('**/*', socket => socket.close());
  await page.evaluate(startupHome => {
    window.testSessionToolsBridge = window.__laolaoSidebar;
    if(startupHome) sessionStorage.removeItem('laolao:startup-home-seen');
    else sessionStorage.setItem('laolao:startup-home-seen', '1');
  }, startupHome);
  await page.addScriptTag({type: 'module', url: new URL(entry, origin).href});
  await page.waitForFunction(() => typeof window.PinkieSessionTools?.expandMentions === 'function');
  await page.evaluate(() => { window.__laolaoSidebar = window.testSessionToolsBridge; });
}

// Inspect the exact packaged entry for the remaining source-level contracts;
// do not read the retired Product script or pin the minifier's variable names.
export async function nativeSessionToolsCode() {
  const {root, entry} = await controlAssets();
  const source = fs.readFileSync(path.join(root, entry.replace(/^\//,'')), 'utf8');
  const start = source.indexOf('field:`pace`');
  const end = source.indexOf('pinkie-chip pinkie-chip--web', start);
  if (start < 300 || end < start) throw Error('Missing native session-tools owner in packaged entry');
  return source.slice(start - 300, end + 1200);
}
