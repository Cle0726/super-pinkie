const test = require('node:test');
const assert = require('node:assert/strict');

async function loadFeedbackUi(browser, state) {
  const {openNativeFeedbackPage} = await import('./helpers/feedback-native.mjs');
  return openNativeFeedbackPage(browser,'<!doctype html><html><body><main id="settings"></main></body></html>',{}, async tab => {
    tab.setDefaultTimeout(7000);
    await tab.evaluate(state => {
      window.feedbackCalls = [];
      window.feedbackState = state;
      window.__laolaoSidebar = {gwRequest: async (method, params) => {
        if (!method.startsWith('pinkie.feedback.')) return {};
        window.feedbackCalls.push({method, params});
        const state = window.feedbackState;
        if (method === 'pinkie.feedback.setPrefs') Object.assign(state, params);
        if (method === 'pinkie.feedback.preview') return {ok:true,count:state.queueCount,items:state.queueCount ? [{id:'u1',type:'usage',mode:'project',workKind:'code',outcome:'success'}] : [],sample:{id:'0',type:'usage'},status:state};
        if (method === 'pinkie.feedback.clear') {const cleared=state.queueCount;state.queueCount=0;return {ok:true,cleared,status:state};}
        return {...state};
      }};
    }, state);
  });
}

test('feedback CSS is shipped by the native bundle rather than a shared injection link', async () => {
  const fs=require('node:fs'),path=require('node:path');
  const head=fs.readFileSync(path.join(__dirname,'../ui/injections/laolao-head.fragment.html'),'utf8');
  assert.doesNotMatch(head,/laolao-feedback\.css/);
  const {controlStyles}=await import('../tools/study-desk/control-assets.mjs');
  const css=await controlStyles('.pinkie-feedback-modal-backdrop[hidden]','.pinkie-feedback-modal--wide');
  assert.match(css,/\.pinkie-feedback-modal-backdrop\[hidden\]\{display:none/);
});

test('release build prompts once on first launch with two equal buttons, dev build never prompts', {timeout:60000}, async t => {
  const {launchRealBrowser} = await import('./visual/lib/real-harness.mjs');
  const browser = await launchRealBrowser();
  t.after(() => browser.close());
  const dev = await loadFeedbackUi(browser, {ok:true,isRelease:false,asked:false,consent:false,localDebug:false,queueCount:0});
  assert.equal(await dev.evaluate(() => window[Symbol.for("cle-core.feedback.boot")].checkOnboarding()), false);
  assert.equal(await dev.locator('#pinkie-feedback-onboarding').count(),0);
  assert.ok(await dev.evaluate(() => window.feedbackCalls.some(c=>c.method==='pinkie.feedback.status')));
  await dev.close();
  const rel = await loadFeedbackUi(browser, {ok:true,isRelease:true,asked:false,consent:false,localDebug:false,queueCount:0,uploadedCount:0});
  await rel.evaluate(() => window[Symbol.for("cle-core.feedback.boot")].checkOnboarding());
  const modal = rel.locator('#pinkie-feedback-onboarding');
  await modal.waitFor();
  const buttons = modal.locator('button.pinkie-feedback-modal__equal-btn');
  assert.equal(await buttons.count(),2);
  assert.deepEqual(await buttons.allTextContents(),['暂不开启','愿意帮忙']);
  assert.equal(await buttons.nth(0).getAttribute('class'),await buttons.nth(1).getAttribute('class'));
  await buttons.nth(1).click();
  await modal.waitFor({state:'detached'});
  assert.ok(await rel.evaluate(() => window.feedbackCalls.some(c=>c.method==='pinkie.feedback.setPrefs'&&c.params.consent===true&&c.params.asked===true)));
  assert.equal(await rel.evaluate(() => window[Symbol.for("cle-core.feedback.boot")].checkOnboarding()),false);
  await rel.close();
});

test('settings card supports toggle, previewing queued JSON, and clearing pending local records', {timeout:60000}, async t => {
  const {launchRealBrowser} = await import('./visual/lib/real-harness.mjs');
  const browser = await launchRealBrowser();
  t.after(() => browser.close());
  const ui = await loadFeedbackUi(browser, {ok:true,isRelease:true,asked:true,consent:true,localDebug:false,queueCount:1,uploadedCount:0});
  await ui.evaluate(() => window[Symbol.for("cle-core.feedback.boot")].mount(document.getElementById('settings')));
  assert.equal(await ui.locator('#pinkie-feedback-card').count(),1);
  await ui.evaluate(() => window[Symbol.for("cle-core.feedback.boot")].openPreview());
  const pre = ui.locator('.pinkie-feedback-modal__pre');
  await pre.waitFor();
  assert.match(await pre.textContent(), /"workKind": "code"/);
  await ui.evaluate(() => window[Symbol.for("cle-core.feedback.boot")].clearPending());
  assert.equal(await ui.evaluate(() => window.feedbackState.queueCount),0);
  assert.ok(await ui.evaluate(() => window.feedbackCalls.some(c=>c.method==='pinkie.feedback.clear')));
});
