const test = require('node:test');
const assert = require('node:assert/strict');

test('follow-up mode stays with the session when the same busy pane is reused', {timeout: 90_000}, async () => {
  const {withNativeQueuePage} = await import('./helpers/native-queue-followup.mjs');
  await withNativeQueuePage(async page => {
    const pane = page.locator('openclaw-chat-pane').first();
    const setup = await pane.evaluate(node => {
      const state = node.state;
      state.sessionKey = 'agent:learning:dashboard:first';
      state.chatRunId = 'first-run';
      state.chatQueue = [];
      state.connected = true;
      // Keep the synthetic busy state alive; no real gateway or model run.
      window.__fake.state.activeRuns.add('first-run');
      node.requestUpdate();
      return node.queueSteer?.diagnostics().ownership;
    });
    assert.equal(setup, 'native');
    const firstScope = () => pane.evaluate(node => ({sessionKey: node.state.sessionKey, runId: node.state.chatRunId, owner: node.queueSteer.diagnostics().ownership}));
    const expectFirst = {sessionKey: 'agent:learning:dashboard:first', runId: 'first-run', owner: 'native'};
    const toggle = pane.locator('.laolao-followup-mode-btn');
    await toggle.waitFor({state: 'visible'});
    assert.equal(await toggle.getAttribute('data-pinkie-followup-mode'), 'steer');
    assert.deepEqual(await firstScope(), expectFirst);
    await toggle.click();
    assert.equal(await pane.evaluate(node => node.queueSteer.controller.getFollowUpMode(node)), 'queue');
    // The click changes controller state synchronously; the Lit DOM update is
    // asynchronous. Await that render, not a delay or a retry of the click.
    await pane.evaluate(node => node.updateComplete);
    assert.equal(await toggle.getAttribute('data-pinkie-followup-mode'), 'queue');
    assert.deepEqual(await firstScope(), expectFirst);
    const got = await pane.evaluate(async node => {
      const state = node.state;
      state.sessionKey = 'agent:project:dashboard:second';
      state.chatRunId = 'second-run';
      window.__fake.state.activeRuns.add('second-run');
      // Check before the next render, just as a first keypress would read it.
      const first = node.queueSteer.controller.getFollowUpMode(node);
      node.requestUpdate();
      await node.updateComplete;
      const after = node.queueSteer.controller.getFollowUpMode(node);
      const attr = node.dataset.pinkieFollowupMode;
      const label = node.querySelector('.laolao-followup-mode-btn')?.dataset.pinkieFollowupMode;
      state.sessionKey = 'agent:learning:dashboard:first';
      const returned = node.queueSteer.controller.getFollowUpMode(node);
      return {first, after, attr, label, returned};
    });
    assert.equal(got.first, 'steer', 'the first keypress must not inherit the old session mode');
    assert.equal(got.after, 'steer');
    assert.equal(got.attr, 'steer');
    assert.equal(got.label, 'steer');
    assert.equal(got.returned, 'steer', 'reused panes do not revive a previous session toggle');
  });
});
