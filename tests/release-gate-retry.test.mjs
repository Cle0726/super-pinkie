// 全套里红了的文件只单独重跑一次，过了也留记录；真坏的、跑到一半崩的、红一大片的都照样失败。
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {readFailures} from '../tools/release-gate/retry-failed.mjs';
import {MAX_RETRY_FILES, reportRetries, retryFailedFiles} from '../tools/release-gate/retry.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const jsonl = rows => rows.map(row => JSON.stringify(row)).join('\n') + '\n';

// 在临时目录里搭一个小仓库，用真的 node --test、报告器和重跑脚本走一遍，和 CI、发版门禁里的命令一样。
function smallRepo(t, files) {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'pinkie-retry-')));
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  for (const folder of ['tests/helpers', 'tools/release-gate']) fs.mkdirSync(path.join(dir, folder), {recursive: true});
  for (const file of ['tests/helpers/leak-exit-check.mjs', ...['failed-files-reporter', 'retry', 'retry-failed', 'run-tests', 'schedule', 'tap'].map(name => `tools/release-gate/${name}.mjs`)]) {
    fs.copyFileSync(path.join(ROOT, file), path.join(dir, file));
  }
  for (const [name, source] of Object.entries(files)) fs.writeFileSync(path.join(dir, 'tests', name), source);
  // NODE_TEST_CONTEXT 会让子进程改用内部报告格式，和 CI 不一样，去掉。
  const {NODE_TEST_CONTEXT, ...rest} = process.env;
  const env = {...rest, GITHUB_STEP_SUMMARY: path.join(dir, 'summary.md'), GITHUB_ACTIONS: 'true', COUNTER: path.join(dir, 'count')};
  const read = file => fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  return {
    dir,
    run: args => spawnSync(process.execPath, args, {cwd: dir, env, encoding: 'utf8', timeout: 60_000}),
    summary: () => read(env.GITHUB_STEP_SUMMARY),
    runs: () => read(env.COUNTER).trim().split('\n').sort(),
  };
}

function runSuiteLikeCi(t, files) {
  const repo = smallRepo(t, files);
  const list = path.join(repo.dir, 'failed.jsonl');
  const first = repo.run(['--test', '--test-force-exit', '--import', './tests/helpers/leak-exit-check.mjs', '--test-reporter=spec', '--test-reporter-destination=stdout',
    '--test-reporter=./tools/release-gate/failed-files-reporter.mjs', `--test-reporter-destination=${list}`, ...Object.keys(files).map(name => 'tests/' + name)]);
  const second = first.status === 0 ? null : repo.run(['tools/release-gate/retry-failed.mjs', list]);
  return {first: first.status, second: second?.status, output: second ? second.stdout + second.stderr : '', summary: repo.summary(), runs: repo.runs()};
}

const head = "import fs from 'node:fs'; import test from 'node:test';\n";
const count = name => `fs.appendFileSync(process.env.COUNTER, '${name}\\n');\n`;
const GOOD = head + count('good') + "test('一直好的', () => {});\n";
const FLAKY = head + count('flaky') + "test('偶发的', () => { if (fs.readFileSync(process.env.COUNTER, 'utf8').split('flaky').length === 2) throw Error('第一遍红'); });\n";
const BROKEN = head + count('broken') + "test('真坏了', () => { throw Error('每遍都红'); });\n";

test('偶发红的文件单独重跑一次就过，只跑它自己，并写进摘要和提醒', t => {
  const result = runSuiteLikeCi(t, {'good.test.mjs': GOOD, 'flaky.test.mjs': FLAKY});
  assert.equal(result.first, 1);
  assert.equal(result.second, 0, result.output);
  assert.deepEqual(result.runs, ['flaky', 'flaky', 'good']);
  assert.match(result.summary, /\| tests\/flaky\.test\.mjs \| 偶发的 \| 过了 \|/);
  assert.match(result.output, /::warning file=tests\/flaky\.test\.mjs,title=重跑后才过的测试::/);
});

test('真坏的文件重跑还是红，整步失败，也不会跑第三遍', t => {
  const result = runSuiteLikeCi(t, {'broken.test.mjs': BROKEN, 'flaky.test.mjs': FLAKY});
  assert.equal(result.second, 1);
  assert.deepEqual(result.runs, ['broken', 'broken', 'flaky', 'flaky']);
  assert.match(result.summary, /\| tests\/broken\.test\.mjs \| 真坏了 \| 还是红 \|/);
});

test('发版门禁同样只重跑红的那一个文件，真坏的照样拦下', t => {
  const flaky = smallRepo(t, {'good.test.mjs': GOOD, 'flaky.test.mjs': FLAKY});
  const passed = flaky.run(['tools/release-gate/run-tests.mjs', '--jobs', '2']);
  assert.equal(passed.status, 0, passed.stdout + passed.stderr);
  assert.deepEqual(flaky.runs(), ['flaky', 'flaky', 'good']);
  assert.match(flaky.summary(), /\| tests\/flaky\.test\.mjs \| 偶发的 \| 过了 \|/);
  assert.match(passed.stdout, /First run: tests\/flaky\.test\.mjs[\s\S]*第一遍红/);

  const broken = smallRepo(t, {'good.test.mjs': GOOD, 'broken.test.mjs': BROKEN});
  const failed = broken.run(['tools/release-gate/run-tests.mjs', '--jobs', '2']);
  assert.equal(failed.status, 1);
  assert.deepEqual(broken.runs(), ['broken', 'broken', 'good']);
  assert.match(failed.stdout, /NEW FAILURE  tests\/broken\.test\.mjs :: 真坏了/);
});

test('测试都过但忘了关服务，重跑同样抓得到', t => {
  const leaky = "import http from 'node:http'; import test from 'node:test';\ntest('漏关服务', () => new Promise(done => http.createServer().listen(0, '127.0.0.1', done)));\n";
  assert.equal(runSuiteLikeCi(t, {'leaky.test.mjs': leaky}).second, 1);
});

test('红的文件太多就不重跑', async () => {
  const failures = Array.from({length: MAX_RETRY_FILES + 1}, (_, i) => ({file: `tests/${i}.test.mjs`, names: ['红']}));
  const ran = [];
  const many = await retryFailedFiles(failures, file => { ran.push(file); return true; });
  assert.deepEqual([many.ran, many.records, ran], [false, [], []]);
  const some = await retryFailedFiles(failures.slice(1), file => { ran.push(file); return true; });
  assert.equal(some.ran, true);
  assert.equal(ran.length, MAX_RETRY_FILES);
});

test('第一遍没跑完、没有文件名、认不出的路径，都不给重跑', () => {
  const failed = {file: path.join(ROOT, 'tests', 'a.test.mjs'), name: '红'};
  assert.deepEqual(readFailures(jsonl([failed, {...failed, name: '又一条'}, {done: true}])), [{file: 'tests/a.test.mjs', names: ['红', '又一条']}]);
  assert.throws(() => readFailures(''), /没有完整跑完/);
  assert.throws(() => readFailures(jsonl([failed])), /没有完整跑完/);
  assert.throws(() => readFailures(jsonl([{done: true}])), /没有一条红的测试/);
  for (const file of [null, '/etc/passwd', 'tests/../tools/x.test.mjs', 'tests/helpers/a.test.mjs']) {
    assert.throws(() => readFailures(jsonl([{file, name: '红'}, {done: true}])), /认不出是哪个文件/, String(file));
  }
});

test('没有重跑就不写摘要', t => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'pinkie-retry-')), 'summary.md');
  t.after(() => fs.rmSync(path.dirname(file), {recursive: true, force: true}));
  reportRetries([], {summaryFile: file, log: assert.fail});
  assert.equal(fs.existsSync(file), false);
});

test('发版门禁和 CI 两份全套都接上了重跑', () => {
  const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8').replaceAll('\r\n', '\n');
  assert.match(read('tools/release-gate/run-tests.mjs'), /retryFailedFiles\(failures,/);
  const ci = read('.github/workflows/ci.yml');
  for (const job of ['portable-checks', 'windows-checks']) {
    const text = ci.split(`\n  ${job}:\n`)[1].split(/\n  [\w-]+:\n/)[0];
    assert.match(text, /--test-reporter=\.\/tools\/release-gate\/failed-files-reporter\.mjs --test-reporter-destination="\$failed" [^\n]*\*\.test\.mjs'? \\\n +\|\| node tools\/release-gate\/retry-failed\.mjs "\$failed"\n/, job);
  }
});
