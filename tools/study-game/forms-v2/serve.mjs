// node tools/study-game/forms-v2/serve.mjs
import fs from 'node:fs';
import {fileURLToPath} from 'node:url';
import {controlAssets} from '../../study-desk/control-assets.mjs';
import {startHarness} from '../../study-desk/harness.mjs';

export async function serveForms() {
  const {entry} = await controlAssets();
  const html = fs.readFileSync(new URL('./demo.html', import.meta.url), 'utf8');
  const harness = await startHarness({routes: [
    {path: '/demo.html', handler(_req, res) {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end(html);
      return true;
    }},
    {path: '/native-entry.js', handler(_req, res) {
      res.writeHead(302, {Location: entry});
      res.end();
      return true;
    }},
  ]});
  return {url: new URL('/demo.html', harness.url).href, close: harness.close};
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const server = await serveForms();
  console.log(server.url);
}
