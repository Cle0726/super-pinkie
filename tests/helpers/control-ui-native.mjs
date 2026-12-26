import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {controlAssets, controlStyleText} from '../../tools/study-desk/control-assets.mjs';

const productUi = fileURLToPath(new URL('../../ui/', import.meta.url));
const fixtureOrigin = 'http://pinkie-native-fixture.test';
const routed = new WeakMap();
const localFixtureOrigins = new Set();
const fixtureMime = {'.js':'application/javascript; charset=utf-8', '.mjs':'application/javascript; charset=utf-8', '.css':'text/css; charset=utf-8', '.woff2':'font/woff2', '.png':'image/png', '.svg':'image/svg+xml', '.webp':'image/webp', '.jpg':'image/jpeg'};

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
    return route.fulfill({path: asset, headers, ...(fixtureMime[path.extname(asset)] ? {contentType: fixtureMime[path.extname(asset)]} : {})});
  });
  // CSS in the packed core also references Product root images and bundled
  // fonts. Keep these real assets on the fixture's intercepted origin rather
  // than allowing requests to an imaginary hostname during native boot.
  const productAssets = path.join(productUi, 'assets');
  const productAsset = url => {
    if (url.origin !== origin || !/^\/(?:fonts\/[^/]+|laolao-[^/]+\.(?:png|webp|jpg|svg))$/.test(url.pathname)) return null;
    const asset = path.resolve(productAssets, '.' + url.pathname);
    return asset.startsWith(productAssets + path.sep) && fs.statSync(asset, {throwIfNoEntry: false})?.isFile() ? asset : null;
  };
  if (origin === fixtureOrigin || localFixtureOrigins.has(origin)) await add(url => Boolean(productAsset(url)), route => {
    const asset = productAsset(new URL(route.request().url()));
    return route.fulfill({path: asset, headers, contentType: fixtureMime[path.extname(asset)]});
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
  // Owned loopback fixtures use real HTTP responses for the entire graph;
  // interception is needed only for callers with their own fixture origin.
  if (!localFixtureOrigins.has(assetOrigin)) await routeControlAssets(page, root, assetOrigin);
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

// Opaque documents need a real, isolated origin. A route-intercepted .test
// hostname can still fail before the module response (ERR_EMPTY_RESPONSE),
// notably after a real-page browser suite. A loopback HTTP server makes
// even a request that escapes Playwright interception deterministic.
async function openLocalFixture(page, body, root) {
  const server = http.createServer((req, res) => {
    res.setHeader('x-pinkie-fixture-transport', 'loopback');
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    if (pathname === '/') {
      res.writeHead(200, {'content-type': 'text/html; charset=utf-8'});
      return res.end(body);
    }
    const bases = pathname.startsWith('/assets/')
      ? [root, productUi]
      : pathname.startsWith('/laolao-vendor-codicons/')
        ? [path.join(productUi, 'injections')]
        : [path.join(productUi, 'assets'), root];
    for (const base of bases) {
      const asset = path.resolve(base, '.' + pathname);
      if (!asset.startsWith(path.resolve(base) + path.sep) || !fs.statSync(asset, {throwIfNoEntry: false})?.isFile()) continue;
      res.writeHead(200, {'content-type': fixtureMime[path.extname(asset)] || (asset.endsWith('.ttf') ? 'font/ttf' : 'application/octet-stream')});
      return res.end(fs.readFileSync(asset));
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const origin = 'http://127.0.0.1:' + server.address().port;
  localFixtureOrigins.add(origin);
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    localFixtureOrigins.delete(origin);
    server.close();
    server.closeAllConnections?.();
  };
  page.once('close', close);
  try {
    // A caller may have registered a broad abort route. Continue only
    // this fixture's own loopback requests to the real local server.
    await page.route(origin + '/**', route => route.continue());
    await page.goto(origin + '/');
  } catch (error) {
    close();
    throw error;
  }
}

// Keep the fixture DOM and localStorage, but run the actual bundled boot registry.
export async function bootControlUi(page, ready, {inlineStyles = false} = {}) {
  const {entry, root} = await controlAssets();
  if (new URL(page.url()).origin === 'null') {
    await openLocalFixture(page, await page.content(), root);
  }
  // An explicit fixture can inline the same compiled stylesheet to avoid
  // depending on a link-load event after the about:blank origin transition.
  await mountControlStyles(page, undefined, {inlineStyles});
  if (!await page.evaluate(() => !!window.Pinkie?.domWatch)) await page.addScriptTag({path: path.join(productUi, 'injections/laolao-dom-watch.js')});
  // Vite emits a relative entry path, but assets always live at the server
  // root, including fixtures opened directly at nested settings routes.
  const entryUrl = new URL(entry, new URL(page.url()).origin).href;
  const failures = [];
  const onFailed = request => failures.push(request.url() + ': ' + request.failure()?.errorText);
  const onResponse = response => {
    if (response.status() >= 400) failures.push(response.url() + ': HTTP ' + response.status());
  };
  const onConsole = message => { if (message.type() === 'error') failures.push(message.text()); };
  page.on('requestfailed', onFailed);
  page.on('response', onResponse);
  page.on('console', onConsole);
  try {
    await page.addScriptTag({type: 'module', url: entryUrl});
  } catch (cause) {
    throw new Error('Failed to load native fixture entry ' + entryUrl + (failures.length ? ': ' + failures.join('; ') : ''), {cause});
  } finally {
    page.off('requestfailed', onFailed);
    page.off('response', onResponse);
    page.off('console', onConsole);
  }
  await page.waitForFunction(ready, null, {timeout: 5000});
}
