import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {installRealControlUi, startRealUiServer, openRealScenePage, launchRealBrowser} from '../visual/lib/real-harness.mjs';

const repoRoot = fileURLToPath(new URL('../../', import.meta.url));
const engine = process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium';

// The production queue bridge is owned by the real Lit pane, not a window global.
// Use the installed pinned package and fake gateway. No send/abort can reach a real host;
// the shared install cache stays read-only.
export async function withNativeQueuePage(action, {scene = 'long-conversation', theme = 'day'} = {}) {
  const installed = installRealControlUi({repoRoot});
  let server, browser, context;
  try {
    server = await startRealUiServer({repoRoot, controlUiDir: installed.controlUiDir, runDir: installed.runDir, ports: [0]});
    browser = await launchRealBrowser(engine);
    const open = browser.newContext.bind(browser);
    const external = [];
    browser.newContext = async (...args) => {
      const c = await open(...args);
      await c.route('**/*', route => {
        const url = new URL(route.request().url());
        if (url.origin === server.origin || ['data:', 'blob:', 'about:'].includes(url.protocol)) return route.continue();
        external.push(url.origin);
        return route.abort();
      });
      await c.routeWebSocket('**/*', socket => { external.push('socket'); socket.close(); });
      return c;
    };
    const ready = await openRealScenePage(browser, server.origin, scene, theme, {timezoneId: 'UTC', lockPerfClock: true});
    ({context} = ready);
    const {page, pageErrors, failedRequests} = ready;
    assert.equal(await page.evaluate(() => window.__laolaoQueueSteer), undefined);
    await action(page);
    assert.deepEqual(pageErrors, []);
    assert.deepEqual(failedRequests, []);
    assert.deepEqual(external, []);
  } finally {
    await context?.close();
    await browser?.close();
    await server?.close();
    installed.cleanup();
  }
}
