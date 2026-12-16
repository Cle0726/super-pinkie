import test from 'node:test';
import assert from 'node:assert/strict';
import {outcomes, appliesToPlatform} from '../tools/release-gate/tap.mjs';

test('release gate distinguishes passed, failed and skipped TAP tests', () => {
  const result = outcomes({file: 'tests/example.test.mjs', code: 1, output: [
    'ok 1 - passing',
    'not ok 2 - failing',
    'ok 3 - skipped # SKIP no browser on this host',
  ].join('\n')});
  assert.deepEqual([...result.passed], ['tests/example.test.mjs :: passing']);
  assert.deepEqual([...result.failed], ['tests/example.test.mjs :: failing']);
  assert.deepEqual([...result.skipped], ['tests/example.test.mjs :: skipped']);
});

test('release gate catches a test process that exits without a TAP failure', () => {
  const result = outcomes({file: 'tests/example.test.mjs', code: 1, output: 'crashed'});
  assert.deepEqual([...result.failed], ['tests/example.test.mjs :: <file failed>']);
});

test('platform-specific failures do not mask failures on another platform', () => {
  const linuxOnly = {reason: 'requires macOS sandbox', platforms: ['linux']};
  assert.equal(appliesToPlatform(linuxOnly, 'linux'), true);
  assert.equal(appliesToPlatform(linuxOnly, 'darwin'), false);
  assert.equal(appliesToPlatform('existing common failure', 'linux'), true);
});

for (const [ending, newline] of [['LF', '\n'], ['CRLF', '\r\n']]) {
  test(`release gate ignores quoted TAP in a Node diagnostic, not real subtests (${ending})`, () => {
    const result = outcomes({file: 'suite', code: 1, output: [
      'TAP version 13',
      '# Subtest: group',
      '    not ok 1 - failed assertion',
      '      ---',
      '      error: |-',
      '        previous fixture output:',
      '        ok 1 - old pass',
      '          ---',
      "          type: 'test'",
      '          ...',
      '        not ok 2 - old failure',
      '        ok 3 - old skip # SKIP missing host',
      '      ...',
      '    ok 2 - next',
      '    ok 3 - unavailable # SKIP wrong host',
      '    not ok 4 - another failure',
      '    1..4',
      'not ok 1 - group',
      'ok 2 - outside',
    ].join(newline)});
    assert.deepEqual([...result.failed], ['suite :: failed assertion', 'suite :: another failure', 'suite :: group']);
    assert.deepEqual([...result.passed], ['suite :: next', 'suite :: outside']);
    assert.deepEqual([...result.skipped], ['suite :: unavailable']);
  });
}

test('a missing diagnostic terminator cannot hide a later failure', () => {
  const result = outcomes({file: 'suite', code: 1, output: [
    'ok 1 - first', '  ---', '  duration_ms: 1', '    not ok 1 - child', 'not ok 2 - parent',
  ].join('\n')});
  assert.deepEqual([...result.failed], ['suite :: child', 'suite :: parent']);
});

test('CRLF skips do not turn into passes or suppress a nonzero exit', () => {
  const result = outcomes({file: 'suite', code: 1, output: 'ok 1 - unavailable # SKIP no host\r\n'});
  assert.deepEqual([...result.skipped], ['suite :: unavailable']);
  assert.deepEqual([...result.passed], []);
  assert.deepEqual([...result.failed], ['suite :: <file failed>']);
});
