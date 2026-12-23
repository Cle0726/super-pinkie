import assert from 'node:assert/strict';
import test from 'node:test';
import {installRealControlUi, launchRealBrowser, openRealScenePage, startRealUiServer} from './visual/lib/real-harness.mjs';

function installSyntheticPlans() {
  let socket = window.WebSocket;
  Object.defineProperty(window, 'WebSocket', {configurable: true, get: () => socket, set(type) {
    const send = type.prototype.send;
    type.prototype.send = function (input) {
      let q;
      try { q = JSON.parse(input); } catch { return send.call(this, input); }
      if (q.type !== 'req') return send.call(this, input);
      const key = q.params?.sessionKey;
      if (q.method === 'chat.history') {
        queueMicrotask(() => this._raw({type:'res', id:q.id, ok:true, payload:{
          sessionKey:key, messages:[
            {role:'user', content:[{type:'text', text:'合成任务'}], timestamp:Date.now()-1200},
            {role:'assistant', content:[{type:'text', text:'合成进度'}], timestamp:Date.now()-800, stopReason:'stop'},
          ],
        }}));
        return;
      }
      return send.call(this, input);
    };
    socket = type;
  }});
}

test('a held plan read does not block the next session or overwrite the newer read on return', {timeout: 120_000}, async t => {
  const ui = installRealControlUi();
  let browser, server;
  t.after(async () => {
    try { await browser?.close(); } finally { try { await server?.close(); } finally { ui.cleanup(); } }
  });
  server = await startRealUiServer({controlUiDir: ui.controlUiDir, runDir: ui.runDir});
  browser = await launchRealBrowser();
  const {page, pageErrors} = await openRealScenePage(browser, server.origin, 'sidebar-expanded', 'day', {initScript:installSyntheticPlans});
  await page.setViewportSize({width:820,height:900});
  await page.evaluate(() => {
    const pane = document.querySelector('openclaw-chat-pane');
    const plan = pane.planController;
    const client = pane.context.gateway.snapshot.client;
    // Native plans belong to the mounted chat pane rather than a window bridge.
    // Distinguish the card's synchronous RPC dispatch from independent status polling.
    const realRefresh = plan.refresh.bind(plan), realRequest = client.request.bind(client);
    const requests = [], replies = [];
    let cardDispatch = false;
    window.__syntheticPlans = {requests, replies, host: document.querySelector('.chat-thread-inner')};
    plan.refresh = (...args) => {
      cardDispatch = true;
      try { return realRefresh(...args); } finally { cardDispatch = false; }
    };
    client.request = (method, params, ...args) => {
      if (method !== 'pinkie.plan.get' || !cardDispatch) return realRequest(method, params, ...args);
      requests.push(params.sessionKey);
      return new Promise(resolve => replies.push(title => resolve({plan:{
        title, items:[{id:'one', text:'合成步骤', status:'pending'}], updatedAt:Date.now(),
      }})));
    };
    plan.refresh();
  });
  const a = 'agent:project:dashboard:harness0001', b = 'agent:project:dashboard:prev01';
  const seen = key => page.evaluate(k => window.__syntheticPlans.requests.filter(x => x === k).length, key);
  const waitRead = (key, count) => page.waitForFunction(([k,n]) => window.__syntheticPlans.requests.filter(x => x === k).length >= n, [key,count], {timeout:4500});
  const answer = (key, sequence, title) => page.evaluate(([k,n,title]) => {
    const {requests,replies} = window.__syntheticPlans;
    replies[requests.reduce((indices, req, i) => req === k ? [...indices,i] : indices, [])[n-1]](title);
  }, [key,sequence,title]);
  const go = async key => {
    await page.evaluate(k => window.__laolaoSidebar.navigateSession(k), key);
    await page.waitForFunction(k => document.querySelector('openclaw-chat-pane')?.state?.sessionKey === k, key, {timeout:5500});
  };
  await waitRead(a,1);
  await go(b);
  assert.equal(await page.evaluate(()=>window.__syntheticPlans.host === document.querySelector('.chat-thread-inner')),true,'switch reuses the same mounted thread');
  await waitRead(b,1).catch(error => assert.fail('new session B needs its own plan read even while A is pending: ' + error.message));
  await answer(b,1,'合成 B');
  await page.getByText('合成 B',{exact:true}).waitFor({timeout:3000});
  await go(a);
  await waitRead(a,2);
  await answer(a,2,'合成 A 最新');
  await page.getByText('合成 A 最新',{exact:true}).waitFor({timeout:3000});
  await answer(a,1,'合成 A 旧回包');
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal(await seen(b),1);
  assert.equal(await page.getByText('合成 A 旧回包',{exact:true}).count(),0);
  assert.equal(await page.getByText('合成 B',{exact:true}).count(),0);
  assert.equal(await page.getByText('合成 A 最新',{exact:true}).count(),1);
  assert.deepEqual([...pageErrors],[]);
});
