import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {controlAssets, controlStyleText} from '../../tools/study-desk/control-assets.mjs';

const productUi = fileURLToPath(new URL('../../ui/', import.meta.url));
const fixtureOrigin = 'http://pinkie-native-fixture.test';
const routed = new WeakMap();

async function routeControlAssets(page, root, origin) {
  // Some fixtures re-register their broad HTML route before every navigation.
  // Renew the exact asset routes last, without accumulating earlier handlers.
  for (const [pattern, handler] of routed.get(page) || []) await page.unroute(pattern, handler);
  const routes = [];
  const add = async (pattern, handler) => {
    await page.route(pattern, handler);
    routes.push([pattern, handler]);
  };
  const headers = {'access-control-allow-origin': '*'};
  await add(origin + '/assets/**', route => {
    const file = path.resolve(root, '.' + new URL(route.request().url()).pathname);
    if (!file.startsWith(path.resolve(root, 'assets') + path.sep)) return route.abort();
    const asset = fs.existsSync(file) ? file : path.join(productUi, path.relative(root, file));
    if (!fs.statSync(asset, {throwIfNoEntry: false})?.isFile()) return route.fulfill({status: 404});
    return route.fulfill({path: asset, headers});
  });
  // The compiled skin imports this Product-owned local CSS and its font.
  // Match only those two assets, including their cache-busting queries.
  for (const name of ['codicon.css', 'codicon.ttf']) {
    await add(url => url.origin === origin && url.pathname === '/laolao-vendor-codicons/' + name, route => route.fulfill({
      path: path.join(productUi, 'injections/laolao-vendor-codicons', name),
      headers,
      contentType: name.endsWith('.css') ? 'text/css' : 'font/ttf',
    }));
  }
  routed.set(page, routes);
}

// Inline styles need absolute asset URLs when the fixture origin is opaque or
// differs from the stylesheet's directory. Preserve data and fragment URLs.
let cachedCodiconCss;
function readCodiconCss() {
  if (cachedCodiconCss === undefined) {
    cachedCodiconCss = fs.readFileSync(path.join(productUi, 'injections/laolao-vendor-codicons/codicon.css'), 'utf8');
  }
  return cachedCodiconCss;
}

function resolveStyleUrls(content, url, {inlineCodicon = false} = {}) {
  const absolute = value => /^(?:[a-z]+:|#)/i.test(value) ? value : new URL(value, url).href;
  return content
    .replace(/@import\s*(["'])([^"']+)\1\s*;/gi, (_, quote, value) => {
      const target = new URL(value, url);
      if (inlineCodicon && target.pathname === '/laolao-vendor-codicons/codicon.css') {
        return resolveStyleUrls(readCodiconCss(), target, {inlineCodicon: false});
      }
      return '@import "' + target.href + '";';
    })
    .replace(/url\((["']?)([^"'()]+)\1\)/gi, (_, quote, value) => 'url("' + absolute(value) + '")');
}

// Mount the actual bundled styles without booting native JS, for fixtures
// that deliberately isolate a component. Optional text supports CSS negative
// controls without changing asset routing or weakening their assertions.
export async function mountControlStyles(page, css, {inlineStyles = false} = {}) {
  const {root, styles} = await controlAssets();
  const origin = new URL(page.url()).origin;
  const assetOrigin = origin === 'null' ? fixtureOrigin : origin;
  await routeControlAssets(page, root, assetOrigin);
  if (css !== undefined) {
    await page.addStyleTag({content: resolveStyleUrls(css, new URL(styles[0], assetOrigin))});
    return;
  }
  for (const href of styles) {
    const url = new URL(href, assetOrigin);
    // WebKit truncates large intercepted CSS. Inline the same source and
    // keep both imported CSS and relative assets rooted at their original URL.
    if (inlineStyles || origin === 'null' || page.context().browser()?.browserType().name() === 'webkit') {
      await page.addStyleTag({content: resolveStyleUrls(await controlStyleText(href), url, {inlineCodicon: inlineStyles})});
    } else {
      await page.addStyleTag({url: url.href});
    }
  }
}

// Keep the fixture DOM and localStorage, but run the actual bundled boot registry.
export async function bootControlUi(page, ready, {inlineStyles = false} = {}) {
  const {entry} = await controlAssets();
  if (new URL(page.url()).origin === 'null') {
    // Static about:blank fixtures need a document origin for the native boot
    // registry and localStorage. Preserve existing markup on navigation.
    const body = await page.content();
    const url = fixtureOrigin + '/';
    await page.route(url, route => route.fulfill({contentType: 'text/html; charset=utf-8', body}), {times: 1});
    await page.goto(url);
  }
  // An explicit fixture can inline the same compiled stylesheet to avoid
  // depending on a link-load event after the about:blank origin transition.
  await mountControlStyles(page, undefined, {inlineStyles});
  if (!await page.evaluate(() => !!window.Pinkie?.domWatch)) await page.addScriptTag({path: path.join(productUi, 'injections/laolao-dom-watch.js')});
  await page.addScriptTag({type: 'module', url: new URL(entry, page.url()).href});
  await page.waitForFunction(ready, null, {timeout: 5000});
}
