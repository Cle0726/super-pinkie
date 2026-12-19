import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';

const {createSessionBoard} = createRequire(import.meta.url)('../ui/injections/laolao-session-board-data.js');

function fixture(t) {
  const reads = [];
  const board = createSessionBoard({
    now: () => 1_000_000,
    setTimeout: () => 1,
    clearTimeout() {},
    gwRequest(method) {
      if (method !== 'sessions.list') return Promise.resolve([]);
      return new Promise(resolve => reads.push(label => resolve({
        sessions: [{key: 'agent:main:synthetic-board', label, hasActiveRun: true}],
      })));
    },
  });
  t.after(() => board.dispose());
  return {board, reads};
}

test('a slow initial list cannot replace the list obtained on reconnect', async t => {
  const {board, reads} = fixture(t);
  const opening = board.start();
  const reconnecting = board.handleReady();
  assert.equal(reads.length, 2);
  reads[1]('current');
  await reconnecting;
  assert.equal(board.view().rows[0]?.title, 'current');
  reads[0]('stale');
  await opening;
  assert.equal(board.view().rows[0]?.title, 'current');
});

test('reopening the board must not briefly paint the prior opening’s pending list', async t => {
  const {board, reads} = fixture(t);
  const seen = [];
  board.subscribe(view => seen.push(view.rows[0]?.title));
  const opening = board.start();
  board.stop();
  const reopening = board.start();
  assert.equal(reads.length, 2);
  reads[0]('stale');
  await opening;
  const whilePending = board.view().rows.length;
  reads[1]('current');
  await reopening;
  assert.equal(whilePending, 0);
  assert.ok(!seen.includes('stale'));
  assert.equal(board.view().rows[0]?.title, 'current');
});
