// Execute local test fixtures with the installed Control UI's actual native
// enginesSync exports. Replay every assertion in node:assert/strict; capture
// operands immediately so later mutation cannot change an earlier assertion.
import {before, after, test} from 'node:test';
import assert from 'node:assert/strict';
import {bootControlUi} from './control-ui-native.mjs';
import {launchRealBrowser} from '../visual/lib/real-harness.mjs';

let browser;
before(async () => {
  browser = await launchRealBrowser(process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium');
}, {timeout:120_000});
after(async () => { await browser?.close(); });

export async function nativeBoardPage(t) {
  const context = await browser.newContext({serviceWorkers:'block'});
  t.after(() => context.close());
  await context.addInitScript(() => {
    window.boardReadyEvents = [];
    window.addEventListener('pinkie:session-board-ready', event => window.boardReadyEvents.push(event.type));
  });
  const page = await context.newPage();
  await page.route('**/*',route => route.abort());
  await page.setContent('<!doctype html><body></body>');
  await bootControlUi(page, () => !!window.Pinkie?.enginesSync?.sessionBoard && !!window.Pinkie.sessionBoard && !!customElements.get('openclaw-app-sidebar'));
  return page;
}

export function nativeBoardTest(name, run, helpers = []) {
  test(name, {timeout:120_000}, async t => {
    const page = await nativeBoardPage(t);
    const result = await page.evaluate(async ({run,helpers}) => {
      const assertions = [];
      const cleanups = [];
      const assert = Object.fromEntries(['equal','notEqual','deepEqual','ok','match','doesNotMatch'].map(method => [
        method, (...args) => assertions.push([method,structuredClone(args)]),
      ]));
      const t = {after: fn => cleanups.push(fn)};
      // Only local test fixture source is evaluated; no production logic is
      // extracted, copied, recreated or intercepted.
      const invoke = new Function('assert','t',`${helpers.join('\n')}\nreturn (${run})(t);`);
      let error = null;
      try { await invoke(assert,t); }
      catch (e) { error = String(e?.stack || e); }
      finally { for (const fn of cleanups.reverse()) await fn(); }
      return {assertions,error};
    }, {run:run.toString(), helpers:helpers.map(fn=>fn.toString())});
    for (const [method,args] of result.assertions) assert[method](...args);
    assert.equal(result.error,null);
    assert.ok(result.assertions.length > 0, 'native test must have exercised an assertion');
  });
}
