// Run "node tests/fixtures/serve-motion.mjs", then open the printed localhost URL.
// Serve the real installed Core CSS before the cold-paint fixture, while keeping
// its synthetic session and controller stubs independent of a real application.
import fs from 'node:fs';
import path from 'node:path';
import {installRealControlUi, startRealUiServer} from '../visual/lib/real-harness.mjs';

process.env.PINKIE_REAL_UI_NO_CACHE = '1'; // only write into our disposable installation
const install = installRealControlUi();
try {
  const root = install.controlUiDir;
  const {styles} = await (await import('../../tools/study-desk/control-assets.mjs')).controlAssets();
  if (!styles.length) throw new Error('No compiled Control UI stylesheets');
  const links = styles.map(href => `<link rel="stylesheet" href="${href}">`).join('\n');
  const fixture = fs.readFileSync(new URL('./motion.html', import.meta.url), 'utf8');
  fs.writeFileSync(path.join(root, 'motion.html'), fixture.replace('<!-- installed-core-styles -->', links));
  const server = await startRealUiServer({controlUiDir: root, runDir: install.runDir, ports: [0]});
  console.log(server.origin + '/motion.html');
  const stop = async () => { await server.close(); install.cleanup(); };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
} catch (error) {
  install.cleanup();
  throw error;
}
