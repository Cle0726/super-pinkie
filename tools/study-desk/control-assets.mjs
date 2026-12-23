// Use the same isolated core build as the real-page tests, never the installed desktop app.
import fs from 'node:fs';
import path from 'node:path';

export async function controlAssets() {
  const {ensureUpstreamOpenClaw} = await import('../../tests/visual/lib/real-harness.mjs');
  const root = process.env.PINKIE_CONTROL_UI_ROOT || path.join(ensureUpstreamOpenClaw(), 'dist/control-ui');
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const entry = html.match(/<script[^>]*type="module"[^>]*src="([^"]+)"/)?.[1];
  if (!entry) throw Error('没有找到真实 control-ui 入口；请设置 PINKIE_CONTROL_UI_ROOT');
  const styles = [...new Set([...html.matchAll(/<link[^>]*href="([^"]*assets\/[^" ]+\.css)"/g)].map(m => m[1]))];
  return {root, entry, styles};
}

// Read the CSS shipped with the same UI entry used by browser fixtures.
export async function controlStyles(...selectors) {
  const {root, styles} = await controlAssets();
  const css = styles.map(file => fs.readFileSync(path.join(root, file), 'utf8')).join('\n');
  for (const selector of selectors) {
    if (!css.includes(selector)) throw Error(`内核样式缺少 ${selector}`);
  }
  return css;
}
