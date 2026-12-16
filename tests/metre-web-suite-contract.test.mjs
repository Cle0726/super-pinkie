// 轨 B：apps/metre-web 专项截图脚手架（tools/pr-shots/metre-web-suite.mjs）的合约单测。
// 纯函数与本地 http 服务器即可覆盖，不启动真实浏览器、不依赖 cle-core 或正式网关。
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {
  FROZEN_TIME_MS, THEMES, VIEWPORTS, SCENARIOS, FORBIDDEN_BRAND_PATTERNS, SHOT_KEYS,
  assertSafePort, assertSafeBaseUrl, parseCliArgs, buildScenarioUrl, buildShotPlan,
  formatShotRecord, evaluateDomMetrics, evaluateRepeatDeterminism, scanBrandLeaks,
  startIsolatedStaticServer, freezeClockScript,
  querySelectorDeep, elementFromPointDeep, activeElementDeep, measureTempoChip,
} from '../tools/pr-shots/metre-web-suite.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SCRIPT = path.join(ROOT, 'tools/pr-shots/metre-web-suite.mjs');
const SCRIPT_SOURCE = fs.readFileSync(SCRIPT, 'utf8');
const TEMP_DIRS = [];

function tmpDir(prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  TEMP_DIRS.push(dir);
  return dir;
}

test.after(() => {
  for (const dir of TEMP_DIRS) fs.rmSync(dir, {recursive: true, force: true});
});

const SHA = (value) => crypto.createHash('sha256').update(value).digest('hex');
const baseMetrics = (extra = {}) => ({
  pageErrors: 0, failedRequests: 0, brandLeaks: 0, minContrastRatio: 7.2, ...extra,
});

test('§5.3 的 12 个场景 ID 完整且顺序一致', () => {
  const expected = [
    'mw-home-recap', 'mw-timeline-stream', 'mw-tempo-chip', 'mw-engine-menu-esc',
    'mw-approval-queue', 'mw-ask-user', 'mw-split-board', 'mw-ensemble-all',
    'mw-side-by-side', 'mw-diff-panel', 'mw-offline-recover', 'mw-lock-curtain',
  ];
  assert.deepEqual(SCENARIOS.map((item) => item.id), expected);
  assert.equal(SCENARIOS.length, 12);
  assert.equal(new Set(SCENARIOS.map((item) => item.id)).size, 12);
  for (const item of SCENARIOS) assert.ok(item.checks.includes('brandLeaks=0'));
});

test('恰好 3 个场景标 narrow，且 820×1180 只出现在这三个场景的计划里', () => {
  const narrowIds = SCENARIOS.filter((item) => item.narrow).map((item) => item.id);
  assert.deepEqual(narrowIds, ['mw-engine-menu-esc', 'mw-split-board', 'mw-ensemble-all']);
  const plan = buildShotPlan({});
  const narrowShots = plan.filter((shot) => shot.viewportKey === 'narrow');
  assert.equal(narrowShots.length, 3 * 2, '3 场景 × 日/夜');
  for (const shot of narrowShots) {
    assert.ok(narrowIds.includes(shot.scenario));
    assert.equal(shot.width, 820);
    assert.equal(shot.height, 1180);
  }
});

test('全量拍摄矩阵精确产出 54 张，每项含 8 个字段', () => {
  const plan = buildShotPlan({scenarios: SCENARIOS, themes: THEMES});
  assert.equal(plan.length, (12 * 2 + 3) * 2);
  assert.equal(plan.length, 54);
  assert.equal(new Set(plan.map((shot) => shot.name)).size, 54);
  assert.equal(new Set(plan.map((shot) => shot.file)).size, 54);
  for (const shot of plan) {
    assert.deepEqual(Object.keys(shot).sort(), ['checks', 'file', 'height', 'name', 'scenario', 'theme', 'viewportKey', 'width']);
    assert.equal(shot.file, `${shot.name}.png`);
    assert.ok(Array.isArray(shot.checks));
  }
  const perTheme = THEMES.map((theme) => plan.filter((shot) => shot.theme === theme).length);
  assert.deepEqual(perTheme, [27, 27]);
});

test('buildShotPlan 支持场景与主题子集，宽度高度取自 VIEWPORTS', () => {
  const plan = buildShotPlan({scenarios: ['mw-home-recap'], themes: ['day']});
  assert.deepEqual(plan.map((shot) => shot.name), ['mw-home-recap-day-wide', 'mw-home-recap-day-compact']);
  assert.deepEqual(plan.map((shot) => [shot.width, shot.height]), [[1440, 900], [1024, 700]]);
  assert.deepEqual(VIEWPORTS, {
    wide: {width: 1440, height: 900}, compact: {width: 1024, height: 700}, narrow: {width: 820, height: 1180},
  });
  assert.throws(() => buildShotPlan({scenarios: ['mw-nope']}), /未知场景/);
});

test('buildScenarioUrl 严格产出 scenario/theme/reducedMotion/highContrast 四参数', () => {
  const url = new URL(buildScenarioUrl('http://127.0.0.1:4321/metre/', {scenario: 'mw-home-recap', theme: 'night'}));
  assert.equal(url.searchParams.get('scenario'), 'mw-home-recap');
  assert.equal(url.searchParams.get('theme'), 'night');
  assert.equal(url.searchParams.get('reducedMotion'), '0');
  assert.equal(url.searchParams.get('highContrast'), '0');
  assert.deepEqual([...url.searchParams.keys()], ['scenario', 'theme', 'reducedMotion', 'highContrast']);
  assert.equal(url.pathname, '/metre/');
  assert.equal(url.port, '4321');
  const on = buildScenarioUrl('http://127.0.0.1:4321/', {scenario: 'mw-split-board', theme: 'day', reducedMotion: true, highContrast: true});
  assert.match(on, /\?scenario=mw-split-board&theme=day&reducedMotion=1&highContrast=1$/);
  assert.throws(() => buildScenarioUrl('http://127.0.0.1:4321/', {scenario: 'mw-nope', theme: 'day'}), /未知场景/);
  assert.throws(() => buildScenarioUrl('http://127.0.0.1:4321/', {scenario: 'mw-home-recap', theme: 'dusk'}), /未知主题/);
});

test('parseCliArgs 按平台给默认浏览器：darwin→webkit，linux/win32→chromium', () => {
  assert.equal(parseCliArgs(['--out', 'shots'], 'darwin').browser, 'webkit');
  assert.equal(parseCliArgs(['--out', 'shots'], 'linux').browser, 'chromium');
  assert.equal(parseCliArgs(['--out', 'shots'], 'win32').browser, 'chromium');
  assert.equal(parseCliArgs(['--out', 'shots', '--browser', 'chromium'], 'darwin').browser, 'chromium');
});

test('parseCliArgs 解析全部标准参数', () => {
  const options = parseCliArgs([
    '--out', 'tmp-shots', '--browser', 'webkit', '--base-url', 'http://127.0.0.1:4321/',
    '--dist', 'apps/metre-web/dist', '--dry-run', '--scenarios', 'mw-home-recap,mw-split-board', '--repeat', '3',
  ], 'darwin', {});
  assert.equal(options.out, path.resolve('tmp-shots'));
  assert.equal(options.browser, 'webkit');
  assert.equal(options.baseUrl, 'http://127.0.0.1:4321/');
  assert.equal(options.dist, path.resolve('apps/metre-web/dist'));
  assert.equal(options.dryRun, true);
  assert.deepEqual(options.scenarios, ['mw-home-recap', 'mw-split-board']);
  assert.equal(options.repeat, 3);
});

test('parseCliArgs 拒绝非法浏览器名、未知参数、缺 --out、非法 repeat 与未知场景', () => {
  assert.throws(() => parseCliArgs(['--out', 'x', '--browser', 'firefox'], 'darwin'), /--browser 只支持/);
  assert.throws(() => parseCliArgs(['--out', 'x', '--bogus'], 'darwin'), /未知参数/);
  assert.throws(() => parseCliArgs(['--browser', 'webkit'], 'darwin'), /缺少 --out/);
  assert.throws(() => parseCliArgs(['--out', 'x', '--repeat', '0'], 'darwin'), /--repeat/);
  assert.throws(() => parseCliArgs(['--out', 'x', '--repeat', 'abc'], 'darwin'), /--repeat/);
  assert.throws(() => parseCliArgs(['--out', 'x', '--scenarios', 'mw-nope'], 'darwin'), /未知场景/);
  assert.throws(() => parseCliArgs(['--out', 'x', '--scenarios', ''], 'darwin'), /至少要给一个/);
  assert.throws(() => parseCliArgs(['--out'], 'darwin'), /--out 需要一个值/);
});

test('assertSafePort 显式拒绝 18789，放行随机空闲端口并拒绝越界', () => {
  assert.throws(() => assertSafePort(18789), /18789/);
  assert.throws(() => assertSafePort('18789'), /18789/);
  assert.throws(() => assertSafePort(0), /不合法/);
  assert.throws(() => assertSafePort(70000), /不合法/);
  assert.throws(() => assertSafePort('abc'), /不合法/);
  assert.equal(assertSafePort(4321), 4321);
  assert.equal(assertSafePort('65535'), 65535);
});

test('assertSafeBaseUrl 显式拒绝 18789 与非 http/https 协议，放行随机端口', () => {
  assert.throws(() => assertSafeBaseUrl('http://127.0.0.1:18789'), /18789/);
  assert.throws(() => assertSafeBaseUrl('http://localhost:18789/metre/'), /18789/);
  assert.throws(() => assertSafeBaseUrl('https://example.com:18789/'), /18789/);
  assert.throws(() => assertSafeBaseUrl('ftp://127.0.0.1:4321/'), /非 http\/https/);
  assert.throws(() => assertSafeBaseUrl('file:///tmp/index.html'), /非 http\/https/);
  assert.throws(() => assertSafeBaseUrl('not a url'), /不是合法 URL/);
  assert.equal(assertSafeBaseUrl('http://127.0.0.1:4321/metre/').port, '4321');
  assert.equal(assertSafeBaseUrl('http://127.0.0.1:18790/').port, '18790');
});

test('parseCliArgs 也守卫环境变量传入的 18789 地址', () => {
  assert.throws(() => parseCliArgs(['--out', 'x'], 'darwin', {PINKIE_METRE_WEB_BASE_URL: 'http://127.0.0.1:18789/'}), /18789/);
  const options = parseCliArgs(['--out', 'x'], 'darwin', {PINKIE_METRE_WEB_BASE_URL: 'http://127.0.0.1:4321/'});
  assert.equal(options.baseUrl, 'http://127.0.0.1:4321/');
});

test('formatShotRecord 精确包含 8 个必填字段且 sha256/bytes 正确', () => {
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
  const record = formatShotRecord({
    name: 'mw-home-recap-day-wide', file: 'mw-home-recap-day-wide.png', os: 'darwin',
    browser: 'webkit', width: 1440, height: 900, pngBuffer: png,
  });
  assert.deepEqual(Object.keys(record).sort(), [...SHOT_KEYS].sort());
  assert.equal(record.bytes, png.length);
  assert.equal(record.sha256, SHA(png));
  assert.equal(record.sha256.length, 64);
  assert.equal(record.name, 'mw-home-recap-day-wide');
  assert.equal(record.os, 'darwin');
  assert.equal(record.browser, 'webkit');
});

test('evaluateDomMetrics 拦截页面错误、失败请求、品牌泄漏与低对比度', () => {
  const ctx = {width: 1440, theme: 'day'};
  assert.equal(evaluateDomMetrics('mw-timeline-stream', baseMetrics(), ctx).ok, true);
  assert.equal(evaluateDomMetrics('mw-timeline-stream', baseMetrics({pageErrors: 1}), ctx).ok, false);
  assert.equal(evaluateDomMetrics('mw-timeline-stream', baseMetrics({failedRequests: 2}), ctx).ok, false);
  assert.equal(evaluateDomMetrics('mw-timeline-stream', baseMetrics({brandLeaks: 1}), ctx).ok, false);
  assert.match(evaluateDomMetrics('mw-timeline-stream', baseMetrics({minContrastRatio: 4.49}), ctx).failures.join('\n'), /minContrastRatio/);
  assert.equal(evaluateDomMetrics('mw-timeline-stream', baseMetrics({minContrastRatio: 4.5}), ctx).ok, true);
  assert.equal(evaluateDomMetrics('mw-timeline-stream', baseMetrics({pageErrors: [], brandLeaks: []}), ctx).ok, true);
});

test('evaluateDomMetrics 从可见文本扫描品牌词，词边界防误伤', () => {
  const ctx = {width: 1440, theme: 'night'};
  const {brandLeaks: _ignored, ...withoutCount} = baseMetrics();
  const clean = {...withoutCount, visibleText: 'T30 与 OpenClawed 和 ArtifactsPanel 都不算泄漏'};
  assert.equal(evaluateDomMetrics('mw-timeline-stream', clean, ctx).ok, true);
  const leaked = {...withoutCount, visibleText: 'Powered by OpenClaw'};
  const result = evaluateDomMetrics('mw-timeline-stream', leaked, ctx);
  assert.equal(result.ok, false);
  assert.match(result.failures.join('\n'), /brandLeaks/);
  assert.deepEqual(scanBrandLeaks('T3 / OpenMaus / Artifacts').map((leak) => leak.name), ['T3', 'OpenMaus', 'Artifacts']);
  assert.equal(FORBIDDEN_BRAND_PATTERNS.length, 4);
});

test('mw-home-recap：舞台净高 ≥180 且月回顾卡零遮挡', () => {
  const ctx = {width: 1024, theme: 'day'};
  assert.equal(evaluateDomMetrics('mw-home-recap', baseMetrics({stageHeight: 180, recapStageOverlapPx: 0}), ctx).ok, true);
  const low = evaluateDomMetrics('mw-home-recap', baseMetrics({stageHeight: 179, recapStageOverlapPx: 0}), ctx);
  assert.equal(low.ok, false);
  assert.match(low.failures.join('\n'), /stageHeight/);
  const overlap = evaluateDomMetrics('mw-home-recap', baseMetrics({stageHeight: 220, recapStageOverlapPx: 1}), ctx);
  assert.equal(overlap.ok, false);
  assert.match(overlap.failures.join('\n'), /recapStageOverlapPx/);
  const missing = evaluateDomMetrics('mw-home-recap', baseMetrics(), ctx);
  assert.equal(missing.ok, false);
});

test('mw-tempo-chip：箭头左缘严格大于文本右缘且零裁切', () => {
  const ctx = {width: 1440, theme: 'day'};
  assert.equal(evaluateDomMetrics('mw-tempo-chip', baseMetrics({arrowLeft: 100.5, textRight: 100, clipped: false}), ctx).ok, true);
  assert.equal(evaluateDomMetrics('mw-tempo-chip', baseMetrics({arrowLeft: 100, textRight: 100, clipped: false}), ctx).ok, false);
  assert.equal(evaluateDomMetrics('mw-tempo-chip', baseMetrics({arrowLeft: Infinity, textRight: 100, clipped: false}), ctx).ok, false);
  assert.equal(evaluateDomMetrics('mw-tempo-chip', baseMetrics({arrowLeft: 99, textRight: 100, clipped: false}), ctx).ok, false);
  assert.equal(evaluateDomMetrics('mw-tempo-chip', baseMetrics({arrowLeft: 100.5, textRight: 100, clipped: true}), ctx).ok, false);
});

test('mw-engine-menu-esc：Esc 关菜单、焦点回芯片、不触发抽屉/总谱', () => {
  const ctx = {width: 820, theme: 'night'};
  const pass = baseMetrics({menuOpenAfterEsc: false, focusReturnedToChip: true, drawerOrBoardTriggered: false});
  assert.equal(evaluateDomMetrics('mw-engine-menu-esc', pass, ctx).ok, true);
  assert.equal(evaluateDomMetrics('mw-engine-menu-esc', {...pass, menuOpenAfterEsc: true}, ctx).ok, false);
  assert.equal(evaluateDomMetrics('mw-engine-menu-esc', {...pass, focusReturnedToChip: false}, ctx).ok, false);
  assert.equal(evaluateDomMetrics('mw-engine-menu-esc', {...pass, drawerOrBoardTriggered: true}, ctx).ok, false);
});

test('mw-split-board：仅 820×1180 要求 .topbar-nav-toggle 被 elementFromPoint 命中', () => {
  const pass = baseMetrics({navToggleHit: true});
  assert.equal(evaluateDomMetrics('mw-split-board', pass, {width: 820, theme: 'day'}).ok, true);
  assert.equal(evaluateDomMetrics('mw-split-board', baseMetrics({navToggleHit: false}), {width: 820, theme: 'day'}).ok, false);
  assert.equal(evaluateDomMetrics('mw-split-board', baseMetrics(), {width: 820, theme: 'day'}).ok, false);
  assert.equal(evaluateDomMetrics('mw-split-board', baseMetrics(), {width: 1440, theme: 'day'}).ok, true);
  assert.equal(evaluateDomMetrics('mw-split-board', baseMetrics({navToggleHit: false}), {width: 1024, theme: 'day'}).ok, true);
});

test('evaluateRepeatDeterminism：repeat=3 全一致 0 抖动，发现漂移即报错', () => {
  const a = SHA('same');
  const same = evaluateRepeatDeterminism([a, a, a]);
  assert.deepEqual({ok: same.ok, jitterCount: same.jitterCount, expected: same.expected}, {ok: true, jitterCount: 0, expected: a});
  const b = SHA('drift');
  const drift = evaluateRepeatDeterminism([a, b, a]);
  assert.equal(drift.ok, false);
  assert.equal(drift.jitterCount, 1);
  assert.deepEqual(drift.drift.map((item) => item.index), [1]);
  assert.throws(() => evaluateRepeatDeterminism([]), /非空/);
  assert.throws(() => evaluateRepeatDeterminism(['not-a-sha']), /非法 sha256/);
});

test('mw-tempo-chip repeat keeps first-frame geometry without widening generic checks', async () => {
  const moduleDir = tmpDir('pinkie-tempo-repeat-');
  const mod = path.join(moduleDir, 'capture.mjs');
  fs.writeFileSync(mod, SCRIPT_SOURCE + '\nexport {captureShot};\n');
  const {captureShot} = await import(pathToFileURL(mod).href);
  const [shot] = buildShotPlan({scenarios: ['mw-tempo-chip'], themes: ['day']});
  const normal = {left: 100.125, ratio: 7};
  const after = {left: 100.25, right: 100.0625, ratio: 6};
  const low = {left: 100.125, ratio: 1.41};
  const touch = {left: 100, ratio: 7};
  const clipped = {left: 100.125, ratio: 7, clipped: true};
  const cases = [
    {frames: [normal], ok: true},
    {frames: [normal, low, after], ok: true},
    {frames: [touch, after], error: /repeat 1:.*arrowLeft/},
    {frames: [normal, {...low, left: 100}, after], error: /repeat 2:.*arrowLeft/},
    {frames: [normal, clipped, after], error: /repeat 2:.*clipped/},
    {frames: [clipped, after], error: /repeat 1:.*clipped/},
    {frames: [normal, after, low], error: /minContrastRatio/},
    {frames: [normal, after, touch], error: /arrowLeft/},
  ];
  for (const {frames, ok = false, error} of cases) {
    let index = 0;
    const dir = tmpDir('pinkie-tempo-frame-');
    const png = Buffer.from('identical synthetic frame');
    const browser = {async newContext() {
      const {left, right = 100, ratio, clipped = false} = frames[index++];
      const page = {
        on() {}, async addInitScript() {}, async goto() {}, async waitForLoadState() {},
        async waitForFunction() {}, async waitForTimeout() {},
        async evaluate(fn) {
          return typeof fn === 'string' ? {arrowLeft: left, textRight: right, clipped}
            : {visibleText: '', minContrastRatio: ratio};
        },
        async screenshot() { return png; },
      };
      return {async newPage() { return page; }, async close() {}};
    }};
    const {entry, record, determinism} = await captureShot(browser, {...shot, browserName: 'chromium'},
      'http://127.0.0.1:4173/', dir, frames.length);
    assert.equal(index, frames.length);
    assert.deepEqual(fs.readFileSync(path.join(dir, shot.file)), png);
    assert.equal(record.sha256, SHA(png));
    assert.deepEqual(determinism.sha256s, frames.map(() => SHA(png)));
    assert.equal(entry.ok, ok);
    assert.equal(entry.metrics.arrowLeft, frames[0].left);
    assert.equal(entry.metrics.textRight, frames[0].right ?? 100);
    assert.equal(entry.metrics.clipped, frames[0].clipped ?? false);
    assert.equal(entry.metrics.minContrastRatio, frames.at(-1).ratio);
    if (error) {
      assert.equal(entry.failures.length, 1);
      assert.match(entry.failures[0], error);
    } else {
      assert.deepEqual(entry.failures, []);
    }
  }
});

test('startIsolatedStaticServer：绑定 127.0.0.1、随机端口、只读并挡住目录穿越（含 /metre base）', async (t) => {
  const dir = tmpDir('pinkie-metre-web-dist-');
  fs.writeFileSync(path.join(dir, 'index.html'), '<!doctype html><title>Metre</title>');
  fs.mkdirSync(path.join(dir, 'assets'));
  fs.writeFileSync(path.join(dir, 'assets', 'app.js'), 'export const ok = 1;\n');
  const server = await startIsolatedStaticServer(dir);
  t.after(() => server.close());
  assert.match(server.origin, /^http:\/\/127\.0\.0\.1:\d+$/);
  assert.notEqual(server.port, 18789);
  assert.ok(server.port > 0 && server.port <= 65535);
  const get = (urlPath) => new Promise((resolve, reject) => {
    http.get(server.origin + urlPath, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => resolve({status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString('utf8')}));
    }).on('error', reject);
  });
  const index = await get('/');
  assert.equal(index.status, 200);
  assert.match(index.body, /Metre/);
  const asset = await get('/assets/app.js');
  assert.equal(asset.status, 200);
  assert.match(asset.body, /ok = 1/);
  assert.equal((await get('/missing.txt')).status, 404);
  for (const indexUrl of ['/metre', '/metre/']) {
    const metreIndex = await get(indexUrl);
    assert.equal(metreIndex.status, 200, indexUrl);
    assert.match(metreIndex.body, /Metre/);
  }
  const metreAsset = await get('/metre/assets/app.js');
  assert.equal(metreAsset.status, 200);
  assert.equal(metreAsset.headers['content-type'], 'application/javascript; charset=utf-8');
  assert.match(metreAsset.body, /ok = 1/);
  assert.equal((await get('/metre/missing.txt')).status, 404);
  // URL 规范化会吃掉 .. 段；无论落到 403 还是 404，都不能把 dist 之外的文件读出来。
  for (const escapeUrl of ['/%2e%2e/%2e%2e/etc/passwd', '/metre/%2e%2e/%2e%2e/etc/passwd']) {
    const escaped = await get(escapeUrl);
    assert.ok([403, 404].includes(escaped.status), `目录穿越必须被拒，${escapeUrl} 实际 ${escaped.status}`);
    assert.doesNotMatch(escaped.body, /root:/);
  }
  await server.close();
});

test('startIsolatedStaticServer 拒绝不存在的 dist 目录', async () => {
  await assert.rejects(() => startIsolatedStaticServer(path.join(os.tmpdir(), 'pinkie-missing-dist-' + process.pid)), /不存在/);
  await assert.rejects(() => startIsolatedStaticServer(''), /缺少 --dist/);
});

test('freezeClockScript 冻结 Date 与 performance.now（lockPerfClock）', () => {
  const script = freezeClockScript(FROZEN_TIME_MS, {lockPerfClock: true});
  assert.match(script, new RegExp(String(FROZEN_TIME_MS)));
  assert.match(script, /performance\.now = \(\) => 0/);
  assert.match(script, /static now\(\)/);
  assert.equal(FROZEN_TIME_MS, Date.parse('2026-12-01T09:00:00.000Z'));
});

test('CLI --dry-run 子进程写出 report.json 与空 shots.jsonl，且无临时目录残留', async (t) => {
  const stub = http.createServer((req, res) => {
    res.writeHead(200, {'content-type': 'text/html; charset=utf-8'});
    res.end('<!doctype html><title>stub</title>');
  });
  await new Promise((resolve) => stub.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => stub.close(resolve)));
  const stubOrigin = `http://127.0.0.1:${stub.address().port}`;
  const outDir = path.join(tmpDir('pinkie-metre-web-out-'), 'shots');
  const before = fs.readdirSync(os.tmpdir()).filter((name) => name.startsWith('pinkie-metre-web-suite-'));
  const result = spawnSync(process.execPath, [
    SCRIPT, '--out', outDir, '--base-url', stubOrigin, '--browser', 'webkit', '--dry-run',
  ], {encoding: 'utf8', timeout: 60000});
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(fs.readFileSync(path.join(outDir, 'report.json'), 'utf8'));
  assert.equal(report.dryRun, true);
  assert.equal(report.plannedShots, 54);
  assert.equal(report.browser, 'webkit');
  assert.equal(report.baseUrl, stubOrigin + '/');
  assert.equal(report.shots.length, 54);
  for (const shot of report.shots) {
    assert.match(shot.url, /\?scenario=mw-[a-z-]+&theme=(day|night)&reducedMotion=0&highContrast=0$/);
    assert.ok(Array.isArray(shot.checks));
    assert.ok(shot.checks.includes('pageErrors=0'));
  }
  assert.ok(fs.existsSync(path.join(outDir, 'shots.jsonl')));
  assert.equal(fs.readFileSync(path.join(outDir, 'shots.jsonl'), 'utf8'), '');
  const after = fs.readdirSync(os.tmpdir()).filter((name) => name.startsWith('pinkie-metre-web-suite-'));
  assert.deepEqual(after, before, '临时状态目录必须清理干净');
});

test('CLI 传入 :18789 时以非零退出码拒绝，且不写报告', () => {
  const outDir = path.join(tmpDir('pinkie-metre-web-reject-'), 'shots');
  const result = spawnSync(process.execPath, [
    SCRIPT, '--out', outDir, '--base-url', 'http://127.0.0.1:18789/', '--dry-run',
  ], {encoding: 'utf8', timeout: 60000});
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /18789/);
  assert.equal(fs.existsSync(path.join(outDir, 'report.json')), false);
});

// —— Lit 嵌套 Shadow DOM 兼容：用纯 JS 假 DOM 覆盖深层查询 / 命中 / 焦点穿透 ——
// 不依赖 jsdom，跨平台可跑；只实现被测函数实际用到的最小 DOM 面。
function fakeMatches(element, selector) {
  if (selector.startsWith('.')) return (element._classes || []).includes(selector.slice(1));
  if (selector.startsWith('#')) return element._attrs?.id === selector.slice(1);
  const attr = selector.match(/^\[([\w-]+)="?([^"\]]*)"?\]$/);
  if (attr) return element._attrs?.[attr[1]] === attr[2];
  return String(element.tagName || '').toLowerCase() === selector.toLowerCase();
}

function fakeElement({tag = 'div', attrs = {}, classes = [], children = [], shadow = null} = {}) {
  const element = {
    tagName: tag.toUpperCase(),
    _attrs: {...attrs},
    _classes: [...classes],
    children: [...children],
    shadowRoot: shadow,
    parentElement: null,
    getAttribute(name) { return this._attrs[name] ?? null; },
    querySelectorAll(selector) {
      const out = [];
      const visit = (node) => {
        for (const child of node.children) {
          if (selector === '*' || fakeMatches(child, selector)) out.push(child);
          visit(child);
        }
      };
      visit(element);
      return out;
    },
    querySelector(selector) {
      return element.querySelectorAll(selector)[0] ?? null;
    },
    contains(node) {
      for (let current = node; current; current = current.parentElement) {
        if (current === element) return true;
      }
      return false;
    },
    getRootNode() {
      let node = element;
      while (node.parentElement) node = node.parentElement;
      return node._root || node;
    },
  };
  for (const child of element.children) child.parentElement = element;
  return element;
}

function fakeShadowRoot(children = []) {
  const root = fakeElement({tag: '#shadow-root', children});
  for (const child of root.children) child._root = root;
  return root;
}

// 走真实的 #839 采集器，再交给判定器；直接喂 clipped: false 抓不到跨胶囊串取。
function tempoFixture({outside, nested = false} = {}) {
  const box = (id, left, width) => {
    const node = fakeElement({attrs: {'data-testid': id}});
    node.rect = {left, right: left + width, top: 10, bottom: 26, width, height: 16};
    node.getBoundingClientRect = () => node.rect;
    node.clientWidth = node.scrollWidth = width;
    node.clientHeight = node.scrollHeight = 16;
    return node;
  };
  const label = box('tempo-label', 10, 50);
  const arrow = box('tempo-arrow', 66, 10);
  arrow._attrs['aria-hidden'] = 'true'; // 装饰箭头不朗读，视觉验收仍必须看得见。
  const chip = box('tempo-chip', 0, 90);
  const parts = [label, arrow].filter((part) => part._attrs['data-testid'] !== outside);
  if (nested) {
    const wrapper = fakeElement({shadow: fakeShadowRoot(parts)});
    chip.shadowRoot = fakeShadowRoot([wrapper]);
    chip.shadowRoot.host = chip;
    wrapper.shadowRoot.host = wrapper;
  } else {
    chip.children = parts;
    for (const part of parts) part.parentElement = chip;
  }
  const stray = [label, arrow].filter((part) => !parts.includes(part));
  const host = fakeElement({children: [chip, ...stray]});
  const doc = fakeElement({tag: 'html', children: [host]});
  doc.defaultView = {innerWidth: 1024, innerHeight: 700, getComputedStyle: (node) => node.style ?? {}};
  const read = () => measureTempoChip(doc);
  const passes = () => evaluateDomMetrics('mw-tempo-chip', baseMetrics(read()), {width: 1024, theme: 'day'}).ok;
  return {chip, label, arrow, host, read, passes};
}

test('mw-tempo-chip：只采集同一胶囊里的标签和箭头，兼容多层 open shadow', () => {
  for (const nested of [false, true]) {
    const fixture = tempoFixture({nested});
    assert.deepEqual(fixture.read(), {arrowLeft: 66, textRight: 60, clipped: false});
    assert.equal(fixture.passes(), true);
  }
  const nestedChip = tempoFixture();
  const other = fakeElement({classes: ['pk-tempo-chip'], children: [nestedChip.arrow]});
  other.matches = (selector) => fakeMatches(other, selector);
  other.parentElement = nestedChip.chip;
  nestedChip.chip.children = [nestedChip.label, other];
  assert.equal(nestedChip.passes(), false);
  const missing = tempoFixture();
  delete missing.chip._attrs['data-testid'];
  assert.equal(missing.passes(), false);
  for (const outside of ['tempo-label', 'tempo-arrow']) {
    assert.equal(tempoFixture({outside}).passes(), false, outside);
  }
});

test('mw-tempo-chip：隐藏、透明、零面积不能用原坐标过关', () => {
  for (const key of ['chip', 'label', 'arrow']) {
    for (const dim of ['width', 'height']) {
      const fixture = tempoFixture();
      fixture[key].rect[dim] = 0;
      assert.equal(fixture.passes(), false, key + ' ' + dim);
    }
    const hidden = tempoFixture();
    hidden[key].style = {visibility: 'hidden'};
    assert.equal(hidden.passes(), false, key);
  }
  const transparent = tempoFixture({nested: true});
  transparent.host.style = {opacity: '0'};
  assert.equal(transparent.passes(), false);
});

test('mw-tempo-chip：祖先隐藏但后代显式可见时，以后代计算出的 visibility 为准', () => {
  const fixture = tempoFixture({nested: true});
  fixture.host.style = {visibility: 'hidden'};
  for (const node of [fixture.chip, fixture.label, fixture.arrow]) node.style = {visibility: 'visible'};
  assert.equal(fixture.passes(), true);
  fixture.arrow.style.visibility = 'hidden';
  assert.equal(fixture.passes(), false);
});

test('mw-tempo-chip：绝对定位箭头越过静态包装层，但受实际定位容器裁切', () => {
  const {chip, label, arrow, read, passes} = tempoFixture();
  chip.style = {position: 'relative'};
  const wrap = fakeElement({children: [label, arrow]});
  wrap.parentElement = chip;
  chip.children = [wrap];
  wrap.style = {position: 'static', overflowX: 'hidden'};
  wrap.getBoundingClientRect = () => ({left: 0, right: 60});
  arrow.style = {position: 'absolute'};
  arrow.offsetParent = chip;
  assert.deepEqual(read(), {arrowLeft: 66, textRight: 60, clipped: false});
  wrap.style.opacity = '0';
  assert.equal(passes(), false);
  wrap.style.opacity = '1';
  wrap.style.position = 'relative';
  arrow.offsetParent = wrap;
  assert.equal(passes(), false);
});

test('mw-tempo-chip：四边紧贴 padding 边可过，进入裁切边框半像素即失败', () => {
  const {host, passes} = tempoFixture();
  host.style = {
    overflowX: 'hidden', overflowY: 'hidden',
    borderTopWidth: '4px', borderRightWidth: '6px', borderBottomWidth: '8px', borderLeftWidth: '10px',
  };
  const box = {left: -10, right: 96, top: 6, bottom: 34};
  host.getBoundingClientRect = () => box;
  assert.equal(passes(), true);
  for (const [edge, delta] of [['left', 0.5], ['right', -0.5], ['top', 0.5], ['bottom', -0.5]]) {
    box[edge] += delta;
    assert.equal(passes(), false, edge);
    box[edge] -= delta;
  }
  host.style.overflowX = host.style.overflowY = 'visible';
  box.right -= 1;
  assert.equal(passes(), true);
});

test('mw-tempo-chip：脱离胶囊的箭头、换行、文字裁切都不能过关', () => {
  const offscreen = tempoFixture();
  offscreen.chip.rect.left = -10;
  assert.equal(offscreen.passes(), false);
  const shifted = tempoFixture();
  Object.assign(shifted.arrow.rect, {left: 85, right: 95});
  assert.equal(shifted.passes(), false);
  const wrapped = tempoFixture();
  Object.assign(wrapped.chip.rect, {height: 40, bottom: 50});
  Object.assign(wrapped.arrow.rect, {top: 28, bottom: 44});
  assert.equal(wrapped.passes(), false);
  const ancestor = tempoFixture();
  ancestor.host.style = {overflowX: 'hidden'};
  ancestor.host.getBoundingClientRect = () => ({left: 0, right: 65});
  assert.equal(ancestor.passes(), false);
  const clipped = tempoFixture();
  clipped.label.scrollWidth += 2;
  assert.equal(clipped.passes(), false);
});

test('querySelectorDeep 穿透多层 open Shadow DOM 命中 nav toggle 与 stage', () => {
  const toggle = fakeElement({classes: ['topbar-nav-toggle']});
  const stage = fakeElement({attrs: {'data-testid': 'metre-stage'}});
  const topbar = fakeElement({tag: 'metre-topbar', shadow: fakeShadowRoot([toggle])});
  const app = fakeElement({tag: 'metre-app', shadow: fakeShadowRoot([topbar, stage])});
  const root = fakeElement({tag: 'body', children: [app]});
  assert.equal(querySelectorDeep(root, '.topbar-nav-toggle'), toggle);
  assert.equal(querySelectorDeep(root, '[data-testid="metre-stage"]'), stage);
  assert.equal(querySelectorDeep(root, '.topbar-nav-toggle')?.parentElement?.parentElement, null);
  // 浅层普通 DOM 命中优先，不依赖 shadow 遍历。
  const plain = fakeElement({classes: ['metre-stage']});
  assert.equal(querySelectorDeep(fakeElement({tag: 'body', children: [plain]}), '.metre-stage'), plain);
  // 无命中返回 null，非法入参也不抛错。
  assert.equal(querySelectorDeep(root, '.not-there'), null);
  assert.equal(querySelectorDeep(null, '.anything'), null);
  assert.equal(querySelectorDeep(root, ''), null);
});

test('elementFromPointDeep 逐层穿透嵌套 shadowRoot.elementFromPoint 命中内层按钮', () => {
  const button = fakeElement({tag: 'button', attrs: {'data-testid': 'inner'}});
  const topbar = fakeElement({tag: 'metre-topbar'});
  const app = fakeElement({tag: 'metre-app'});
  topbar.shadowRoot = fakeShadowRoot([button]);
  app.shadowRoot = fakeShadowRoot([topbar]);
  app.shadowRoot.elementFromPoint = () => topbar;
  topbar.shadowRoot.elementFromPoint = () => button;
  const root = fakeElement({tag: 'html'});
  root.elementFromPoint = () => app;
  assert.equal(elementFromPointDeep(root, 10, 20), button);
  // 自指循环安全终止：shadowRoot.elementFromPoint 返回自身时停在该层。
  const self = fakeElement({tag: 'metre-self'});
  self.shadowRoot = fakeShadowRoot([]);
  self.shadowRoot.elementFromPoint = () => self;
  const loopRoot = fakeElement({tag: 'html'});
  loopRoot.elementFromPoint = () => self;
  assert.equal(elementFromPointDeep(loopRoot, 1, 1), self);
  // 没有 shadowRoot 时返回最外层命中；无命中返回 null。
  const plain = fakeElement({tag: 'div'});
  const plainRoot = fakeElement({tag: 'html'});
  plainRoot.elementFromPoint = () => plain;
  assert.equal(elementFromPointDeep(plainRoot, 1, 1), plain);
  plainRoot.elementFromPoint = () => null;
  assert.equal(elementFromPointDeep(plainRoot, 1, 1), null);
});

test('activeElementDeep 逐层穿透嵌套 shadowRoot.activeElement 找回深层焦点并防循环', () => {
  const input = fakeElement({tag: 'input'});
  const chip = fakeElement({tag: 'metre-chip'});
  const app = fakeElement({tag: 'metre-app'});
  chip.shadowRoot = fakeShadowRoot([input]);
  chip.shadowRoot.activeElement = input;
  app.shadowRoot = fakeShadowRoot([chip]);
  app.shadowRoot.activeElement = chip;
  const doc = fakeElement({tag: 'html'});
  doc.activeElement = app;
  assert.equal(activeElementDeep(doc), input);
  // 自指循环安全终止。
  const self = fakeElement({tag: 'metre-self'});
  self.shadowRoot = fakeShadowRoot([]);
  self.shadowRoot.activeElement = self;
  const loopDoc = fakeElement({tag: 'html'});
  loopDoc.activeElement = self;
  assert.equal(activeElementDeep(loopDoc), self);
  // 普通焦点元素原样返回；无焦点返回 null。
  const plain = fakeElement({tag: 'button'});
  const plainDoc = fakeElement({tag: 'html'});
  plainDoc.activeElement = plain;
  assert.equal(activeElementDeep(plainDoc), plain);
  plainDoc.activeElement = null;
  assert.equal(activeElementDeep(plainDoc), null);
});

test('脚手架源码契约：场景评估已切深层查询/穿透命中/深层焦点/跨 ShadowRoot 背景回溯', () => {
  assert.match(SCRIPT_SOURCE, /export function querySelectorDeep\(root, selector\)/);
  assert.match(SCRIPT_SOURCE, /export function elementFromPointDeep\(root, x, y\)/);
  assert.match(SCRIPT_SOURCE, /export function activeElementDeep\(root\)/);
  // 场景选择器一律走深层查询，而不是裸 document.querySelector。
  assert.match(SCRIPT_SOURCE, /querySelectorDeep\(document, selector\)/);
  assert.doesNotMatch(SCRIPT_SOURCE, /document\.querySelector\(/);
  // 焦点回归用 activeElementDeep，且兼容 chip 自身 / 浅层子节点 / shadowRoot 内三种落点。
  assert.match(SCRIPT_SOURCE, /activeElementDeep\(document\)/);
  assert.match(SCRIPT_SOURCE, /chip\?\.shadowRoot\?\.contains\?\.\(active\)/);
  assert.doesNotMatch(SCRIPT_SOURCE, /document\.activeElement/);
  // 820×1180 命中校验走 elementFromPointDeep。
  assert.match(SCRIPT_SOURCE, /elementFromPointDeep\(document, rect\.left \+ rect\.width \/ 2/);
  // 背景色回溯跨 ShadowRoot 边界。
  assert.match(SCRIPT_SOURCE, /getRootNode\(\)\?\.host/);
  // 文本遍历穿透所有 open shadowRoot。
  assert.match(SCRIPT_SOURCE, /element\?\.shadowRoot/);
  // 页面就绪等待 hook。
  assert.match(SCRIPT_SOURCE, /globalThis\.Pinkie\?\.metreWeb/);
  assert.match(SCRIPT_SOURCE, /globalThis\.Pinkie\.metreWeb\.ready === true/);
});

test('脚手架源码：ESM + shebang，引用字体冻结与确定性截图选项，不连 18789', () => {
  assert.match(SCRIPT_SOURCE, /^#!\/usr\/bin\/env node/);
  assert.match(SCRIPT_SOURCE, /installRealCaptureFontFreeze/);
  assert.match(SCRIPT_SOURCE, /animations: 'disabled'/);
  assert.match(SCRIPT_SOURCE, /caret: 'hide'/);
  assert.match(SCRIPT_SOURCE, /lockPerfClock: true/);
  assert.match(SCRIPT_SOURCE, /fileURLToPath\(import\.meta\.url\)/);
  assert.match(SCRIPT_SOURCE, /process\.argv\[1\]/);
  assert.doesNotMatch(SCRIPT_SOURCE, /ws:\/\/|localhost:18789|127\.0\.0\.1:18789/);
  assert.match(SCRIPT_SOURCE, /FORBIDDEN_PORT = 18789/);
  if (process.platform !== 'win32') {
    assert.ok(fs.statSync(SCRIPT).mode & 0o111, '脚手架应可执行');
  }
});
