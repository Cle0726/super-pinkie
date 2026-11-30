import assert from 'node:assert/strict';
import {assertSessionRuntime} from '../../services/mode-architecture/provider-adapter.mjs';

// Reusable acceptance fixture protocol for P5-1..3. makeRuntime() creates a fresh isolated
// session and returns {runtime, controls, dispose?}. Controls translate the test stimuli into
// provider-protocol input, not manufactured observations. snapshot() reads actual projected
// state {turnStatus, children: [{id, status}], pendingApprovals: [...]}; events() returns
// captured adapter events. Controls: beginBackground(), completeBackground(), beginChild(),
// finishParent(), openApproval(), fail(error), snapshot(), events(). They may all be async.
// The fixture creates the parent thread and uses threadId='parent', turnId='turn', childId='child'.
// Adapter start/interrupt calls must go through the real runtime under test. finishParent()
// simulates a provider terminal message, not the child finishing. dispose() releases resources.
export async function runAdapterTraps(makeRuntime) {
  async function scenario(run) {
    const fixture = await makeRuntime();
    try {
      assertSessionRuntime(fixture.runtime);
      await run(fixture.runtime, fixture.controls);
    } finally {
      await fixture.dispose?.();
    }
  }
  const threadId = 'parent', turnId = 'turn', childId = 'child';
  const start = runtime => runtime.startTurn({threadId, turnId});
  const stop = runtime => runtime.interruptTurn({threadId, turnId});
  const isRunning = state => ['running', 'starting'].includes(state.turnStatus);

  await scenario(async (runtime, controls) => {
    await stop(runtime);
    // A pre-empted start may reject; it must not activate the turn either way.
    try { await start(runtime); } catch {}
    assert.equal(isRunning(await controls.snapshot()), false, 'pre-start stop left turn running');
    const events = await controls.events();
    assert.equal(events.some(e => e.kind === 'provider_turn.updated' && e.status === 'running'), false,
      'pre-start stop emitted a running turn');
  });
  await scenario(async (runtime, controls) => {
    await start(runtime);
    assert.equal((await controls.snapshot()).turnStatus, 'running', 'turn did not start');
    await controls.beginBackground();
    const before = (await controls.events()).length;
    await controls.completeBackground();
    const after = (await controls.events()).slice(before);
    assert.ok(after.some(e => e.kind === 'background_work.updated' && e.threadId === threadId &&
      e.status === 'completed'), 'background completion did not notify parent');
  });
  await scenario(async (runtime, controls) => {
    await start(runtime);
    assert.equal((await controls.snapshot()).turnStatus, 'running', 'turn did not start');
    await controls.beginChild();
    assert.ok((await controls.snapshot()).children.some(c => c.id === childId && c.status === 'running'),
      'child must be running before parent ends');
    await controls.finishParent();
    const snapshot = await controls.snapshot();
    assert.equal(snapshot.turnStatus, 'completed', 'parent must end before checking child');
    assert.ok(snapshot.children.some(c => c.id === childId && c.status === 'running'),
      'child lost when parent ended');
  });
  for (const ending of ['failure', 'stop']) await scenario(async (runtime, controls) => {
    await start(runtime);
    assert.equal((await controls.snapshot()).turnStatus, 'running', 'turn did not start');
    await controls.openApproval();
    assert.ok((await controls.snapshot()).pendingApprovals.length > 0, 'approval was not opened');
    if (ending === 'failure') await controls.fail(new Error('provider failed'));
    else await stop(runtime);
    const snapshot = await controls.snapshot();
    assert.equal(snapshot.turnStatus, ending === 'failure' ? 'failed' : 'interrupted', `${ending} did not end turn`);
    assert.equal(snapshot.pendingApprovals.length, 0, `${ending} left a pending approval`);
  });
  await scenario(async (runtime, controls) => {
    await start(runtime);
    const before = (await controls.events()).length;
    await controls.fail(new Error('429 rate limit'));
    const events = (await controls.events()).slice(before);
    assert.ok(events.some(e => e.kind === 'turn.terminal' && e.status === 'failed' &&
      e.failure?.class === 'usage_limit'), 'quota failure was not emitted as usage_limit');
  });
}
