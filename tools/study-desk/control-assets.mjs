// Use the same isolated core build as the real-page tests, never the installed desktop app.
import fs from 'node:fs';
import path from 'node:path';

const assetsByInput = new Map();
const cssByAssets = new WeakMap();
const combinedCssByAssets = new WeakMap();
function cacheKey() {
  return JSON.stringify([
    process.env.PINKIE_CONTROL_UI_ROOT,
    process.env.PINKIE_CLE_CORE_TARBALL,
    process.env.PINKIE_CORE_CACHE_DIR,
    process.env.PINKIE_REAL_OPENCLAW_CACHE,
    process.env.PINKIE_CORE,
  ]);
}

export function controlAssets() {
  const key = cacheKey();
  if (!assetsByInput.has(key)) {
    assetsByInput.set(key, loadControlAssets().catch(error => {
      assetsByInput.delete(key);
      throw error;
    }));
  }
  return assetsByInput.get(key);
}

async function loadControlAssets() {
  const {ensureUpstreamOpenClaw} = await import('../../tests/visual/lib/real-harness.mjs');
  const root = process.env.PINKIE_CONTROL_UI_ROOT || path.join(ensureUpstreamOpenClaw(), 'dist/control-ui');
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const entry = html.match(/<script[^>]*type="module"[^>]*src="([^"]+)"/)?.[1];
  if (!entry) throw Error('没有找到真实 control-ui 入口；请设置 PINKIE_CONTROL_UI_ROOT');
  const styles = [...new Set([...html.matchAll(/<link[^>]*href="([^"]*assets\/[^" ]+\.css)"/g)].map(m => m[1]))];
  return {root, entry, styles};
}

function readStyleText(assets, href) {
  const {root, styles} = assets;
  if (!styles.includes(href)) throw Error(`Unknown control-ui stylesheet: ${href}`);
  if (!cssByAssets.has(assets)) cssByAssets.set(assets, new Map());
  const cssTexts = cssByAssets.get(assets);
  if (!cssTexts.has(href)) cssTexts.set(href, fs.readFileSync(path.join(root, href), 'utf8'));
  return cssTexts.get(href);
}

export async function controlStyleText(href) {
  return readStyleText(await controlAssets(), href);
}

// Read the CSS shipped with the same UI entry used by browser fixtures.
export async function controlStyles(...selectors) {
  const assets = await controlAssets();
  if (!combinedCssByAssets.has(assets)) {
    combinedCssByAssets.set(assets, assets.styles.map(href => readStyleText(assets, href)).join('\n'));
  }
  const css = combinedCssByAssets.get(assets);
  for (const selector of selectors) {
    if (!css.includes(selector)) throw Error(`内核样式缺少 ${selector}`);
  }
  return css;
}
