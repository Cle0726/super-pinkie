import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {EngineRoutes} from '../services/mode-architecture/engine-routes.mjs';

function temp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pinkie-routes-'));
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  return path.join(dir, 'routes.json');
}

test('routes and projections survive a fresh instance and update atomically', t => {
  const file = temp(t);
  const first = new EngineRoutes(file);
  first.set('thread-1', {provider: 'codex', providerThreadId: 'external-1', status: 'running', items: [{kind: 'you', text: 'hi'}]});
  const second = new EngineRoutes(file);
  assert.deepEqual(second.get('thread-1'), {provider: 'codex', providerThreadId: 'external-1', status: 'running', items: [{kind: 'you', text: 'hi'}]});
  second.set('thread-1', {status: 'completed'});
  assert.equal(first.get('thread-1').status, 'completed');
  assert.equal(first.get('thread-1').providerThreadId, 'external-1');
  assert.deepEqual(fs.readdirSync(path.dirname(file)), ['routes.json']);
});

test('missing routes remain distinguishable from legacy sessions and corruption is not overwritten', t => {
  const file = temp(t), routes = new EngineRoutes(file);
  assert.equal(routes.get('legacy-thread'), null);
  fs.writeFileSync(file, '{broken');
  assert.throws(() => routes.get('legacy-thread'), SyntaxError);
  assert.throws(() => routes.set('new', {provider: 'codex'}), SyntaxError);
  assert.equal(fs.readFileSync(file, 'utf8'), '{broken');
});
