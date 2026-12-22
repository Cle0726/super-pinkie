// Temporary capture on the same signed-core test runners as the release checks.
import '../tests/visual/lib/empty-upstream-env.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as h from '../tests/visual/lib/real-harness.mjs';
import {installRealCaptureFontFreeze} from '../tests/visual/lib/real-capture-freeze.mjs';
import {comparePng, decodePng} from '../tests/visual/lib/png-diff.mjs';
const out = path.join(process.env.RUNNER_TEMP, 'review-1181');
assert.ok(process.env.PINKIE_CLE_CORE_TARBALL);
fs.mkdirSync(out, {recursive:true});
const ui = h.installRealControlUi();
let server, browser;
try {
  server = await h.startRealUiServer({...ui,repoRoot:h.REPO_ROOT,ports:[0]});
  browser = await h.launchRealBrowser();
  installRealCaptureFontFreeze(browser);
  for (const scene of ['metre-board','settings']) for (const theme of ['day','night']) {
    const file = scene+'-'+theme+'.png';
    let reference;
    for (let run = 0; run < 3; run++) {
      const {png, pageErrors, failedRequests} = await h.captureRealScenePng(browser,server.origin,scene,theme);
      assert.deepEqual(pageErrors, []);
      assert.deepEqual(failedRequests, []);
      const {width,height} = decodePng(png);
      assert.deepEqual([width,height], [1280,800]);
      if (reference) assert.equal(comparePng(png,reference,{channelTolerance:0}).diffPixels,0,file);
      reference = png;
    }
    console.log(file, '3 identical captures', comparePng(reference,fs.readFileSync(path.join('tests/visual/real-baseline',process.platform,file)),{channelTolerance:0}).diffPercent);
    fs.writeFileSync(path.join(out,file), reference);
  }
} finally {
  try { await browser?.close(); } finally { try { await server?.close(); } finally { ui.cleanup(); } }
}
