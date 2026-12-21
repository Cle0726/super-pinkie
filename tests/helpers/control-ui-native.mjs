import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {controlAssets} from '../../tools/study-desk/control-assets.mjs';

// Keep the fixture DOM and localStorage, but run the actual bundled boot registry.
export async function bootControlUi(page, ready) {
  const {root, entry, styles} = await controlAssets();
  const origin = new URL(page.url()).origin;
  await page.route(origin + '/assets/**', route => {
    const file = path.resolve(root, '.' + new URL(route.request().url()).pathname);
    if (!file.startsWith(path.resolve(root, 'assets') + path.sep)) return route.abort();
    const asset = fs.existsSync(file) ? file : path.join(fileURLToPath(new URL('../../ui/', import.meta.url)), path.relative(root, file));
    if (!fs.statSync(asset, {throwIfNoEntry: false})?.isFile()) return route.fulfill({status: 404});
    return route.fulfill({path: asset});
  });
  for (const href of styles) {
    const url = new URL(href, page.url());
    // WebKit stops parsing large intercepted stylesheets partway through.
    // Inline the same bundle there, resolving relative assets against its original URL.
    if (page.context().browser()?.browserType().name() === 'webkit') {
      const content = fs.readFileSync(path.join(root, href), 'utf8').replace(
        /url\((["']?)(?![a-z]+:|[/#])([^"'()]+)\1\)/gi,
        (_, quote, file) => 'url("' + new URL(file, url).href + '")',
      );
      await page.addStyleTag({content});
    } else {
      await page.addStyleTag({url: url.href});
    }
  }
  if (!await page.evaluate(() => !!window.Pinkie?.domWatch)) await page.addScriptTag({path: fileURLToPath(new URL('../../ui/injections/laolao-dom-watch.js', import.meta.url))});
  await page.addScriptTag({type: 'module', url: new URL(entry, page.url()).href});
  await page.waitForFunction(ready, null, {timeout: 5000});
}
