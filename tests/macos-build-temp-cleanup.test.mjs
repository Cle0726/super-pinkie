// macdev5 待办：desktop/macos/build.sh 的 4 个隔离构建临时目录（OPENCLAW_BUILD_HOME /
// OPENCLAW_CORE_STAGE_ROOT / OPENCLAW_COMPAT_STAGE_ROOT / CUA_VERIFY_DIR）在
// `trap cleanup_build_temps EXIT` 下，失败退出 / 被信号中断时应该不留残留。
//
// 范围说明（本次只加 tests/，不改 build.sh）：
// cleanup_build_temps 只认 case 里的 4 个 mktemp -d 目录 basename 前缀，CUA_ARCHIVE_TEMP
// 的 `.download.$$` 临时文件（build.sh 里下载 cua-driver 校验失败时留下）和 ARCHIVE_TEMP 的
// `.zip.$$` 临时文件（打包 zip 阶段失败时留下）都不是 mktemp -d 的目录，也不在那个 case 的
// 匹配范围内，本来就不会被这个 trap 清理——这是已知的真实缺口，写进了
// reports/macos-audit-macdev5-20261130.md，这里用一条反向断言把现状钉住，不去断言"无残留"。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawn, spawnSync} from 'node:child_process';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const build = fs.readFileSync(path.join(root, 'desktop/macos/build.sh'), 'utf8');
const run = process.platform === 'darwin' ? test : test.skip;

function extractBetween(src, startNeedle, endNeedle) {
  const start = src.indexOf(startNeedle);
  assert.ok(start >= 0, `build.sh no longer contains ${JSON.stringify(startNeedle)}`);
  const end = src.indexOf(endNeedle, start);
  assert.ok(end >= 0, `build.sh no longer contains ${JSON.stringify(endNeedle)} after ${JSON.stringify(startNeedle)}`);
  return src.slice(start, end + endNeedle.length);
}

function extractMktempLine(varName) {
  const re = new RegExp(`^\\s*${varName}="\\$\\(mktemp -d "[^"]*"\\)"\\s*$`, 'm');
  const m = build.match(re);
  assert.ok(m, `build.sh no longer has a single-line mktemp -d assignment for ${varName}`);
  return m[0].trim();
}

// 真实从 build.sh 里扣出来的内容，不是重写：4 个变量的空声明 + cleanup_build_temps()
// 函数体 + trap 注册这一整块（对应 build.sh 现在的第 60-73 行左右）。
const TRAP_BLOCK = extractBetween(build, 'OPENCLAW_BUILD_HOME=""', 'trap cleanup_build_temps EXIT');
const MKTEMP_HOME = extractMktempLine('OPENCLAW_BUILD_HOME');
const MKTEMP_CORE = extractMktempLine('OPENCLAW_CORE_STAGE_ROOT');
const MKTEMP_COMPAT = extractMktempLine('OPENCLAW_COMPAT_STAGE_ROOT');
const MKTEMP_CUA = extractMktempLine('CUA_VERIFY_DIR');

function makeSandbox() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'pinkie-build-trap-test-'));
}

function writeHarness(sandboxTmp, name, body) {
  const file = path.join(sandboxTmp, name);
  fs.writeFileSync(file, `#!/usr/bin/env bash\nset -euo pipefail\n${body}\n`);
  return file;
}

run('build.sh 的 4 个隔离构建临时目录在失败路径（exit 1）下被 trap 清理，不留残留', () => {
  const sandboxTmp = makeSandbox();
  try {
    const file = writeHarness(sandboxTmp, 'harness-fail.sh', `
${TRAP_BLOCK}

${MKTEMP_HOME}
${MKTEMP_CORE}
${MKTEMP_COMPAT}
${MKTEMP_CUA}
touch "$OPENCLAW_BUILD_HOME/marker" "$OPENCLAW_CORE_STAGE_ROOT/marker" "$OPENCLAW_COMPAT_STAGE_ROOT/marker" "$CUA_VERIFY_DIR/marker"
echo "DIRS:$OPENCLAW_BUILD_HOME|$OPENCLAW_CORE_STAGE_ROOT|$OPENCLAW_COMPAT_STAGE_ROOT|$CUA_VERIFY_DIR"
exit 1
`);
    const result = spawnSync('bash', [file], {env: {...process.env, TMPDIR: sandboxTmp}, encoding: 'utf8'});
    assert.equal(result.status, 1, `harness 没有像真实构建失败那样以 exit 1 退出: stdout=${result.stdout} stderr=${result.stderr}`);
    const line = (result.stdout || '').split('\n').find((l) => l.startsWith('DIRS:'));
    assert.ok(line, `harness 没有打印出已创建的目录: stdout=${result.stdout} stderr=${result.stderr}`);
    const dirs = line.slice('DIRS:'.length).split('|');
    assert.equal(dirs.length, 4);
    for (const dir of dirs) {
      assert.equal(fs.existsSync(dir), false, `${dir} 本该在 cleanup_build_temps 的失败路径里被删掉，但还在`);
    }
  } finally {
    fs.rmSync(sandboxTmp, {recursive: true, force: true});
  }
});

run('build.sh 的 4 个隔离构建临时目录在被 SIGTERM 中断时也被 trap 清理', async () => {
  const sandboxTmp = makeSandbox();
  let child;
  try {
    const file = writeHarness(sandboxTmp, 'harness-signal.sh', `
${TRAP_BLOCK}

${MKTEMP_HOME}
${MKTEMP_CORE}
${MKTEMP_COMPAT}
${MKTEMP_CUA}
touch "$OPENCLAW_BUILD_HOME/marker" "$OPENCLAW_CORE_STAGE_ROOT/marker" "$OPENCLAW_COMPAT_STAGE_ROOT/marker" "$CUA_VERIFY_DIR/marker"
echo "DIRS:$OPENCLAW_BUILD_HOME|$OPENCLAW_CORE_STAGE_ROOT|$OPENCLAW_COMPAT_STAGE_ROOT|$CUA_VERIFY_DIR"
sleep 30
`);
    child = spawn('bash', [file], {env: {...process.env, TMPDIR: sandboxTmp}});
    let stdout = '';
    const dirs = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`等 DIRS 行超时; stdout 目前: ${stdout}`)), 10000);
      child.stdout.on('data', (chunk) => {
        stdout += chunk.toString();
        const m = stdout.match(/DIRS:([^\n]+)/);
        if (m) {
          clearTimeout(timer);
          resolve(m[1].split('|'));
        }
      });
      child.on('error', reject);
    });
    assert.equal(dirs.length, 4);
    for (const dir of dirs) {
      assert.ok(fs.existsSync(dir), `前提条件不满足：发信号前 ${dir} 应该已经存在`);
    }
    const exitInfo = new Promise((resolve) => child.on('exit', (code, signal) => resolve({code, signal})));
    child.kill('SIGTERM');
    await exitInfo;
    for (const dir of dirs) {
      assert.equal(fs.existsSync(dir), false, `${dir} 本该在 cleanup_build_temps 响应 SIGTERM 中断时被删掉，但还在`);
    }
  } finally {
    if (child && child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    fs.rmSync(sandboxTmp, {recursive: true, force: true});
  }
});

run('build.sh 的 4 个隔离构建临时目录在只创建了一部分时失败，cleanup_build_temps 不报错也不误删', () => {
  const sandboxTmp = makeSandbox();
  try {
    // 模拟真实时序里最早的失败点：trap 已经注册（第 73 行），但只有
    // OPENCLAW_BUILD_HOME 被 mktemp 出来（第 77 行），其余 3 个变量还是空字符串
    // （对应比如 core-manifest.mjs install 失败、第 112-116 行 exit 1 之前的窗口）。
    const file = writeHarness(sandboxTmp, 'harness-partial.sh', `
${TRAP_BLOCK}

${MKTEMP_HOME}
touch "$OPENCLAW_BUILD_HOME/marker"
echo "HOME_DIR:$OPENCLAW_BUILD_HOME"
exit 1
`);
    const result = spawnSync('bash', [file], {env: {...process.env, TMPDIR: sandboxTmp}, encoding: 'utf8'});
    assert.equal(result.status, 1, `harness 没有以 exit 1 退出: stdout=${result.stdout} stderr=${result.stderr}`);
    assert.equal(result.stderr || '', '', `cleanup_build_temps 面对未设置的其余 3 个变量时不应该报错: stderr=${result.stderr}`);
    const line = (result.stdout || '').split('\n').find((l) => l.startsWith('HOME_DIR:'));
    assert.ok(line, `harness 没有打印出已创建的目录: stdout=${result.stdout}`);
    const dir = line.slice('HOME_DIR:'.length);
    assert.equal(fs.existsSync(dir), false, `${dir} 本该被清理掉，但还在`);
  } finally {
    fs.rmSync(sandboxTmp, {recursive: true, force: true});
  }
});

run('已知缺口（不修复，只留痕）：cleanup_build_temps 碰不到 CUA_ARCHIVE_TEMP 的 .download.$$ 和 ARCHIVE_TEMP 的 .zip.$$ 残留文件', () => {
  // build.sh 第 171 行: CUA_ARCHIVE_TEMP="$CUA_DRIVER_ARCHIVE_SOURCE.download.$$"
  //   —— sha256 校验失败（第 174-177 行 exit 1）时，这个半下载文件原地留在 CUA 缓存目录。
  // build.sh 第 429 行: ARCHIVE_TEMP="$OUTPUT_ROOT/.$ARCHIVE_BASE-$VERSION.zip.$$"
  //   —— ditto/mv 之间失败时，这个临时 zip 留在 OUTPUT_ROOT 里。
  // 两者都是 mktemp 建的普通文件，不是 cleanup_build_temps case 认的那 4 种 mktemp -d
  // 目录 basename，所以这条 trap 天生看不到它们——这里直接调用从 build.sh 扣出来的
  // 真实 cleanup_build_temps 函数来证明这一点，而不是重新描述一遍逻辑。
  assert.ok(
    build.includes('CUA_ARCHIVE_TEMP="$CUA_DRIVER_ARCHIVE_SOURCE.download.$$"'),
    'build.sh 里 CUA_ARCHIVE_TEMP 的下载临时文件命名已变化，需要重新核对这条已知缺口是否还成立'
  );
  assert.ok(
    build.includes('ARCHIVE_TEMP="$OUTPUT_ROOT/.$ARCHIVE_BASE-$VERSION.zip.$$"'),
    'build.sh 里 ARCHIVE_TEMP 的打包临时文件命名已变化，需要重新核对这条已知缺口是否还成立'
  );

  const sandboxTmp = makeSandbox();
  try {
    const file = writeHarness(sandboxTmp, 'harness-known-gap.sh', `
${TRAP_BLOCK}

DOWNLOAD_LEFTOVER="$(mktemp "\${TMPDIR:-/tmp}/cua-driver-rs-0.22.0-darwin-universal.tar.gz.download.XXXXXX")"
ZIP_LEFTOVER="$(mktemp "\${TMPDIR:-/tmp}/.super-pinkie-macos-9.9.9.zip.XXXXXX")"
cleanup_build_temps
echo "LEFTOVERS:$DOWNLOAD_LEFTOVER|$ZIP_LEFTOVER"
`);
    const result = spawnSync('bash', [file], {env: {...process.env, TMPDIR: sandboxTmp}, encoding: 'utf8'});
    assert.equal(result.status, 0, `harness 本身不该失败: stdout=${result.stdout} stderr=${result.stderr}`);
    const line = (result.stdout || '').split('\n').find((l) => l.startsWith('LEFTOVERS:'));
    assert.ok(line, `harness 没有打印出残留文件路径: stdout=${result.stdout}`);
    const [downloadLeftover, zipLeftover] = line.slice('LEFTOVERS:'.length).split('|');
    // 反向断言：现状是残留的，不是"无残留"。这两行变红说明 cleanup_build_temps 的
    // 覆盖范围被扩大了（缺口被顺手修复），到时候把这条已知缺口从报告里摘掉即可。
    assert.ok(fs.existsSync(downloadLeftover), `已知缺口现状应该是 ${downloadLeftover} 残留下来 —— 如果这里断言失败说明缺口已被修复，请更新 reports/macos-audit-macdev5-20261130.md`);
    assert.ok(fs.existsSync(zipLeftover), `已知缺口现状应该是 ${zipLeftover} 残留下来 —— 如果这里断言失败说明缺口已被修复，请更新 reports/macos-audit-macdev5-20261130.md`);
  } finally {
    fs.rmSync(sandboxTmp, {recursive: true, force: true});
  }
});
