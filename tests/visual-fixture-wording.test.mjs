import assert from 'node:assert/strict';
import test from 'node:test';
import {REAL_LONG_HISTORY, REAL_SHORT_HISTORY} from './visual/lib/real-harness.mjs';

test('real-page seeded history contains no OpenClaw in displayable content', () => {
  for (const [name, history] of [['short', REAL_SHORT_HISTORY], ['long', REAL_LONG_HISTORY]]) {
    assert.ok(history.some((message) => message.role === 'assistant'), `${name} must contain an assistant reply`);
    assert.ok(history.some((message) => message.role === 'user'), `${name} must contain a user message`);
    for (const message of history) {
      for (const part of message.content ?? []) {
        for (const value of [part.text, part.thinking]) {
          if (typeof value === 'string') assert.doesNotMatch(value, /openclaw/i, `${name}: ${message.role} ${part.type}`);
        }
      }
    }
  }
  assert.ok(REAL_LONG_HISTORY.some((message) => message.role === 'toolResult'));
  assert.ok(REAL_LONG_HISTORY.some((message) => message.content?.some((part) => part.type === 'thinking')));
});
