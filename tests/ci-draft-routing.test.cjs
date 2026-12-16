const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {test} = require('node:test');

const read = name => fs.readFileSync(path.join(__dirname, '..', '.github', 'workflows', name + '.yml'), 'utf8').replaceAll('\r\n', '\n');
const gate = "github.event_name != 'pull_request' || github.event.pull_request.draft != true || startsWith(github.event.pull_request.title, '[full-ci]')";
const trusted = "github.event_name != 'pull_request' || github.event.pull_request.head.repo.full_name == github.repository";

// Read job-level conditions only. An if on an individual step would still allocate a runner.
function jobConditions(source) {
  const jobs = source.split(/^jobs:\n/m)[1];
  assert.ok(jobs);
  const blocks = jobs.split(/^  ([\w-]+):\n/m);
  const result = {};
  for (let i = 1; i < blocks.length; i += 2) {
    result[blocks[i]] = [...blocks[i + 1].matchAll(/^    if: (.+)$/gm)].map(m => m[1]);
  }
  return result;
}

for (const [name, jobs] of [
  ['ci', ['portable-checks', 'macos-check', 'windows-build', 'windows-checks', 'cle-core-checks']],
  ['macos-webkit', ['webkit-suite']],
]) {
  test(name + ': defer heavy draft jobs, run full CI on ready, preserve main and fork policy', () => {
    const source = read(name);
    assert.match(source, /^  pull_request:\n    types: \[opened, synchronize, reopened, ready_for_review\]$/m);
    assert.match(source, /^  push:\n    branches: \[main\]$/m);
    assert.match(source, /^  cancel-in-progress: true$/m);
    const conditions = jobConditions(source);
    assert.deepEqual(Object.keys(conditions).sort(), [...jobs].sort());
    for (const job of jobs) {
      const expected = job === 'cle-core-checks' ? '(' + trusted + ') && (' + gate + ')' : gate;
      assert.deepEqual(conditions[job], [expected], job);
    }
    if (name === 'ci') assert.match(source, /windows-build:\n(?:    if: .+\n)?    needs: \[portable-checks, macos-check\]/);
    else assert.match(source, /^  workflow_dispatch:/m);
  });
}

test('every draft still receives the code health ratchet', () => {
  const health = read('health');
  assert.match(health, /^  pull_request:\n  push:/m);
  assert.deepEqual(jobConditions(health).ratchet, []);
  assert.match(health, /node tools\/health\/compare-baseline\.mjs/);
});
