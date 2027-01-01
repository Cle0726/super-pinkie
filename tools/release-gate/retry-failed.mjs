#!/usr/bin/env node
// CI 里全套 node --test 红了以后接着跑：node tools/release-gate/retry-failed.mjs <failed-files-reporter 写的文件>
// 只重跑红了的那几个文件，全过才返回 0。名单不完整、没有文件名、红得太多，一律直接失败。
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {MAX_RETRY_FILES, reportRetries, retryFailedFiles} from './retry.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

export function readFailures(text, repoRoot = root) {
  const rows = text.split('\n').filter(Boolean).map(line => JSON.parse(line));
  if (!rows.at(-1)?.done) throw new Error('第一遍没有完整跑完，不重跑');
  const byFile = new Map();
  for (const {file, name} of rows.slice(0, -1)) {
    const relative = file && path.relative(repoRoot, path.resolve(repoRoot, file)).split(path.sep).join('/');
    if (!relative || !/^tests\/[^/]+\.test\.[cm]js$/.test(relative)) throw new Error(`红了的测试认不出是哪个文件，不重跑：${file ?? name}`);
    byFile.set(relative, [...(byFile.get(relative) ?? []), name]);
  }
  if (!byFile.size) throw new Error('第一遍失败了，但没有一条红的测试，不重跑');
  return [...byFile].map(([file, names]) => ({file, names}));
}

function runFile(file) {
  console.log(`\n--- 单独重跑 ${file} ---`);
  return spawnSync(process.execPath, ['--test', '--test-force-exit', '--test-timeout=600000',
    '--import', './tests/helpers/leak-exit-check.mjs', '--test-reporter=spec', file], {cwd: root, stdio: 'inherit'}).status === 0;
}

async function main([listFile]) {
  const failures = readFailures(fs.readFileSync(listFile, 'utf8'));
  const {ran, records} = await retryFailedFiles(failures, runFile);
  if (!ran) {
    console.log(`红了 ${failures.length} 个文件，超过 ${MAX_RETRY_FILES} 个，不重跑：\n${failures.map(({file}) => file).join('\n')}`);
    return 1;
  }
  reportRetries(records);
  return records.every(({passed}) => passed) ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then(code => process.exit(code), error => { console.error(error.message); process.exit(1); });
}
