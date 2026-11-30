// Contract & unit tests for macOS WebKit CI hardening:
// - tools/ci/run-macos-webkit.mjs: skippedFiles reporting on budget exceeded, --only filtering,
//   and fatal summary evidence on early setup errors.
// - .github/workflows/macos-webkit.yml: persist-credentials: false, aligned push/PR paths,
//   injection-safe workflow_dispatch.inputs.only via env var, and if-no-files-found: error.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {readTestList} from '../tools/ci/run-macos-webkit.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RUNNER = path.join(ROOT, 'tools', 'ci', 'run-macos-webkit.mjs');
const WORKFLOW_PATH = path.join(ROOT, '.github', 'workflows', 'macos-webkit.yml');

function runWebkitRunner(args, {stepSummaryPath}) {
  const env = {...process.env, GITHUB_STEP_SUMMARY: stepSummaryPath};
  return spawnSync(process.execPath, [RUNNER, ...args], {
    cwd: ROOT,
    env,
    encoding: 'utf8',
  });
}

function extractTriggerPaths(yamlText, triggerName) {
  const lines = yamlText.replace(/\r\n/g, '\n').split('\n');
  const onIdx = lines.findIndex((l) => /^on:\s*$/.test(l));
  assert.ok(onIdx >= 0, 'workflow must declare on:');
  const triggerRe = new RegExp(`^  ${triggerName}:\\s*$`);
  let start = -1;
  for (let i = onIdx + 1; i < lines.length; i += 1) {
    if (/^\S/.test(lines[i]) && !lines[i].startsWith('#')) break;
    if (triggerRe.test(lines[i])) {
      start = i;
      break;
    }
  }
  assert.ok(start >= 0, `workflow must declare on.${triggerName}`);
  const block = [];
  for (let i = start + 1; i < lines.length; i += 1) {
    if (/^\S/.test(lines[i]) && !lines[i].startsWith('#')) break;
    if (/^  [A-Za-z0-9_-]+:\s*/.test(lines[i])) break;
    block.push(lines[i]);
  }
  const pathsIdx = block.findIndex((l) => /^    paths:\s*$/.test(l));
  assert.ok(pathsIdx >= 0, `on.${triggerName} must declare paths:`);
  const paths = [];
  for (let i = pathsIdx + 1; i < block.length; i += 1) {
    const line = block[i];
    if (/^\s*#/.test(line) || line.trim() === '') continue;
    const item = /^      -\s+(.+)$/.exec(line);
    if (!item) break;
    paths.push(item[1].trim().replace(/^(['"])(.*)\1$/, '$2'));
  }
  return {block: block.join('\n'), paths};
}

function parseSteps(yamlText) {
  const lines = yamlText.replace(/\r\n/g, '\n').split('\n');
  const stepsIdx = lines.findIndex((l) => /^    steps:\s*$/.test(l));
  assert.ok(stepsIdx >= 0, 'workflow job must declare steps:');
  const steps = [];
  let cur = null;
  for (let i = stepsIdx + 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (/^\S/.test(line) && !line.startsWith('#')) break;
    if (/^  [A-Za-z0-9_-]+:\s*$/.test(line)) break;
    if (/^      -\s/.test(line)) {
      cur = [line];
      steps.push(cur);
    } else if (cur) {
      cur.push(line);
    }
  }
  return steps.map((s) => s.join('\n'));
}

test('readTestList strips comments, inline comments, CRLF, and blank lines', () => {
  const input = [
    '# header comment',
    '',
    '  tests/a.test.mjs  ',
    'tests/b.test.mjs # inline comment',
    '   # indented comment',
    'tests/c.test.mjs',
  ].join('\r\n');
  assert.deepEqual(readTestList(input), [
    'tests/a.test.mjs',
    'tests/b.test.mjs',
    'tests/c.test.mjs',
  ]);
});

test('run-macos-webkit records skippedFiles in order in summary.json and summary.md when budget is exceeded', (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pinkie-webkit-budget-'));
  t.after(() => fs.rmSync(tmpDir, {recursive: true, force: true}));

  const file1 = path.join(tmpDir, '01-slow-pass.test.mjs');
  const file2 = path.join(tmpDir, '02-skipped-first.test.mjs');
  const file3 = path.join(tmpDir, '03-skipped-second.test.mjs');

  fs.writeFileSync(
    file1,
    `import test from 'node:test';\n`
    + `import assert from 'node:assert/strict';\n`
    + `test('slow pass consumes suite budget', async () => {\n`
    + `  await new Promise((r) => setTimeout(r, 1200));\n`
    + `  assert.ok(true);\n`
    + `});\n`,
  );
  const fastPass = `import test from 'node:test';\nimport assert from 'node:assert/strict';\ntest('fast pass', () => { assert.ok(true); });\n`;
  fs.writeFileSync(file2, fastPass);
  fs.writeFileSync(file3, fastPass);

  const listPath = path.join(tmpDir, 'webkit-ci.list');
  const artifactDir = path.join(tmpDir, 'artifacts');
  const stepSummaryPath = path.join(tmpDir, 'step-summary.md');
  fs.writeFileSync(listPath, `# budget test list\n${file1}\n${file2}\n${file3}\n`);

  // 0.015 min = 900ms: file1 starts immediately (<5ms) and sleeps 1200ms,
  // so file2 and file3 are deterministically skipped on macOS, Linux, and Windows.
  const res = runWebkitRunner(
    ['--list', listPath, '--artifact-dir', artifactDir, '--concurrency', '1', '--max-minutes', '0.015'],
    {stepSummaryPath},
  );

  assert.equal(res.status, 1, `expected exit 1 on budget exceeded:\n${res.stdout}\n${res.stderr}`);
  const summary = JSON.parse(fs.readFileSync(path.join(artifactDir, 'summary.json'), 'utf8'));
  assert.equal(summary.ok, false);
  assert.equal(summary.budgetExceeded, true);
  assert.equal(summary.totalFiles, 3);
  assert.equal(summary.completedFiles, 1);
  assert.equal(summary.passedFiles, 1);
  assert.equal(summary.failedFiles, 0);
  assert.deepEqual(summary.skippedFiles, [file2, file3]);

  const md = fs.readFileSync(path.join(artifactDir, 'summary.md'), 'utf8');
  assert.match(md, /## Skipped files \(budget exceeded\)/);
  assert.match(md, /2 skipped/);
  assert.doesNotMatch(md, /## Failed files/);
  const idx2 = md.indexOf(`- \`${file2}\``);
  const idx3 = md.indexOf(`- \`${file3}\``);
  assert.ok(idx2 >= 0, `expected ${file2} in summary.md:\n${md}`);
  assert.ok(idx3 > idx2, `expected ${file3} after ${file2} in summary.md:\n${md}`);

  const stepSummary = fs.readFileSync(stepSummaryPath, 'utf8');
  assert.match(stepSummary, /## Skipped files \(budget exceeded\)/);
  assert.ok(stepSummary.includes(file2) && stepSummary.includes(file3));
});

test('run-macos-webkit --only selects matching files and writes fatal summary evidence on setup errors', (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pinkie-webkit-only-'));
  t.after(() => fs.rmSync(tmpDir, {recursive: true, force: true}));

  const alpha = path.join(tmpDir, 'alpha.test.mjs');
  const beta = path.join(tmpDir, 'beta.test.mjs');
  const fastPass = `import test from 'node:test';\nimport assert from 'node:assert/strict';\ntest('ok', () => { assert.ok(true); });\n`;
  fs.writeFileSync(alpha, fastPass);
  fs.writeFileSync(beta, fastPass);

  const listPath = path.join(tmpDir, 'webkit-ci.list');
  fs.writeFileSync(listPath, `${alpha}\n${beta}\n`);

  // 1. Normal --only pass leaves skippedFiles empty and omits the skipped heading.
  const passDir = path.join(tmpDir, 'artifacts-pass');
  const passSummary = path.join(tmpDir, 'step-pass.md');
  const passRes = runWebkitRunner(
    ['--list', listPath, '--artifact-dir', passDir, '--concurrency', '1', '--max-minutes', '2', '--only', 'beta.test.mjs'],
    {stepSummaryPath: passSummary},
  );
  assert.equal(passRes.status, 0, `expected exit 0:\n${passRes.stdout}\n${passRes.stderr}`);
  const summary = JSON.parse(fs.readFileSync(path.join(passDir, 'summary.json'), 'utf8'));
  assert.equal(summary.ok, true);
  assert.equal(summary.totalFiles, 1);
  assert.equal(summary.completedFiles, 1);
  assert.equal(summary.budgetExceeded, false);
  assert.deepEqual(summary.skippedFiles, []);
  assert.equal(summary.results[0].file, beta);
  const md = fs.readFileSync(path.join(passDir, 'summary.md'), 'utf8');
  assert.doesNotMatch(md, /## Skipped files \(budget exceeded\)/);

  // 2. Unmatched --only exits 1 and still writes summary.json / summary.md evidence.
  const noMatchDir = path.join(tmpDir, 'artifacts-nomatch');
  const noMatchSummary = path.join(tmpDir, 'step-nomatch.md');
  const noMatchRes = runWebkitRunner(
    ['--list', listPath, '--artifact-dir', noMatchDir, '--only', 'does-not-exist'],
    {stepSummaryPath: noMatchSummary},
  );
  assert.equal(noMatchRes.status, 1);
  const noMatchJson = JSON.parse(fs.readFileSync(path.join(noMatchDir, 'summary.json'), 'utf8'));
  assert.equal(noMatchJson.ok, false);
  assert.match(noMatchJson.fatalError, /No test files selected/);
  assert.deepEqual(noMatchJson.skippedFiles, []);
  const noMatchMd = fs.readFileSync(path.join(noMatchDir, 'summary.md'), 'utf8');
  assert.match(noMatchMd, /- Status: FAIL/);
  assert.match(noMatchMd, /Fatal error:/);

  // 3. Missing listed file exits 1 and still writes summary.json / summary.md evidence.
  const badListPath = path.join(tmpDir, 'bad-webkit-ci.list');
  fs.writeFileSync(badListPath, `${path.join(tmpDir, 'missing.test.mjs')}\n`);
  const missingDir = path.join(tmpDir, 'artifacts-missing');
  const missingSummary = path.join(tmpDir, 'step-missing.md');
  const missingRes = runWebkitRunner(
    ['--list', badListPath, '--artifact-dir', missingDir],
    {stepSummaryPath: missingSummary},
  );
  assert.equal(missingRes.status, 1);
  const missingJson = JSON.parse(fs.readFileSync(path.join(missingDir, 'summary.json'), 'utf8'));
  assert.equal(missingJson.ok, false);
  assert.match(missingJson.fatalError, /Listed test file does not exist/);
  assert.ok(fs.existsSync(path.join(missingDir, 'summary.md')));
});

test('macos-webkit.yml enforces CI hardening baseline', () => {
  const workflow = fs.readFileSync(WORKFLOW_PATH, 'utf8').replace(/\r\n/g, '\n');

  // Read-only permissions & no dangerous triggers.
  assert.match(workflow, /^permissions:\n  contents: read\n/m);
  assert.doesNotMatch(workflow, /write-all|contents: write|pull_request_target/);

  // push.branches: [main] uses the exact same paths filter as pull_request.
  const push = extractTriggerPaths(workflow, 'push');
  const pr = extractTriggerPaths(workflow, 'pull_request');
  assert.match(push.block, /^    branches:\s*\[main\]\s*$/m);
  assert.ok(push.paths.length >= 5, 'expected non-empty paths filter');
  assert.deepEqual(push.paths, pr.paths, 'push.paths must match pull_request.paths');
  for (const required of ['ui/**', 'tests/webkit-*', 'tools/**', '.github/workflows/macos-webkit.yml']) {
    assert.ok(push.paths.includes(required), `push.paths must include ${required}`);
  }

  // workflow_dispatch exposes optional string input `only` defaulting to empty string.
  const dispatchMatch = /^  workflow_dispatch:\n([\s\S]*?)(?=^\S|\n  [A-Za-z0-9_-]+:)/m.exec(workflow);
  assert.ok(dispatchMatch, 'workflow must declare workflow_dispatch with inputs');
  const dispatchBlock = dispatchMatch[1];
  assert.match(dispatchBlock, /^    inputs:\n      only:\n/m, 'workflow_dispatch must define input `only`');
  assert.match(dispatchBlock, /^        type:\s*string\s*$/m, 'inputs.only must be type string');
  assert.match(dispatchBlock, /^        default:\s*(?:""|'')\s*$/m, 'inputs.only must default to empty string');
  assert.doesNotMatch(dispatchBlock, /^        required:\s*true\s*$/m, 'inputs.only must be optional');

  const steps = parseSteps(workflow);

  // actions/checkout@v4 explicitly disables credential persistence.
  const checkoutStep = steps.find((s) => /uses:\s*actions\/checkout@v4\b/.test(s));
  assert.ok(checkoutStep, 'workflow must use actions/checkout@v4');
  assert.match(checkoutStep, /persist-credentials:\s*false/);

  // Run step binds ONLY_FILES via env (never raw ${{ inputs.only }} inside run:).
  const runStep = steps.find((s) => /tools\/ci\/run-macos-webkit\.mjs/.test(s));
  assert.ok(runStep, 'workflow must invoke tools/ci/run-macos-webkit.mjs');
  assert.match(runStep, /env:\n[\s\S]*?ONLY_FILES:\s*\$\{\{\s*inputs\.only\s*\}\}/);
  const runBody = runStep.split(/^\s*run:\s*\|?\s*$/m)[1] || '';
  assert.ok(runBody.length > 0, 'run step must have a run script body');
  assert.doesNotMatch(runBody, /\$\{\{\s*(?:github\.event\.)?inputs\.only\s*\}\}/, 'never interpolate inputs.only directly inside run:');
  assert.match(runBody, /--only\s+"\$ONLY_FILES"/, 'must forward ONLY_FILES safely quoted to --only');
  assert.match(runBody, /\bif\s+\[\s*-n\s+"?\$\{ONLY_FILES/, 'must only pass --only when ONLY_FILES is non-empty');

  // Upload step fails loudly if no evidence files were produced.
  const uploadStep = steps.find((s) => /uses:\s*actions\/upload-artifact@v4\b/.test(s));
  assert.ok(uploadStep, 'workflow must use actions/upload-artifact@v4');
  assert.match(uploadStep, /if:\s*always\(\)/);
  assert.match(uploadStep, /if-no-files-found:\s*error/);
  assert.doesNotMatch(uploadStep, /if-no-files-found:\s*warn/);
});
