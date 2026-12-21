const test = require('node:test');
const assert = require('node:assert/strict');
let browser, server, page, handler;
const warnings = [], errors = [];
test.before(async () => {
  const h = await import('../../tools/study-desk/harness.mjs');
  server = await h.startHarness({handler(method) {
    if (method === 'pinkie.learning.game.state') throw Error('unknown method');
    return handler(method);
  }});
  browser = await h.launchWithHarness(server, () => h.playwright().chromium.launch({headless:true,channel:'chrome'}));
  page = await browser.newPage();
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', msg => { if (msg.type()==='warning' && /看板渲染失败|生词本渲染失败/.test(msg.text())) warnings.push(msg.text()); });
  await page.addInitScript(()=>{localStorage.clear();localStorage.setItem('pinkie.motion.reduce.v1','1');});
});
test.after(async () => { try { await browser?.close(); } finally { await server?.close(); } });
test.afterEach(() => assert.deepEqual(errors, []));
const RAW_JS_ERROR = /Cannot read|undefined|is not a function|is not iterable|TypeError/;
async function mount(view, respond) {
  handler = respond;
  warnings.length = errors.length = 0;
  await page.goto(server.url);
  await page.locator('#pinkie-study-desk').waitFor();
  await page.evaluate(id=>window.Pinkie.learning.desk.go(id), view);
}
module.exports = {mount, warnings, RAW_JS_ERROR, getPage:()=>page};
