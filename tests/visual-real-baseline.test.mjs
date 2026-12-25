// M5 rework: real-page visual baseline regression suite.
// Installs openclaw@<runtime-manifest> in an isolated temp dir, applies Pinkie UI
// via tools/ui-parity/bundle.py and tools/assets/stamp.mjs, opens the real
// dist/control-ui/index.html behind a fake server that answers like the real
// gateway (see tests/visual/lib/real-harness.mjs), and captures all 12 scenes x 2
// themes (24 PNGs) at fixed 1280x800.
//
// Baselines live ONLY in tests/visual/real-baseline/<platform>/ (24 PNGs each):
//   linux/  captured by Linux Chromium on CI (portable-checks)
//   win32/  captured on Windows with the same pinned Playwright Chromium
// The legacy tests/visual/baseline/ is never read or written here.
//
// Every platform with a baseline set is compared strictly (<= 0.1% pixels).
// Modes:
// - PINKIE_VISUAL_UPDATE=1  : rewrite tests/visual/real-baseline/<platform>/*.png
//                             (refused under CI: CI must never skip the comparison)
// - PINKIE_VISUAL_REPEAT=3  : capture N times in a row and assert 0 px jitter
// - PINKIE_VISUAL_REPORT=1  : print a JSON summary line
// - PINKIE_VISUAL_ENGINE=chromium|chrome|msedge : override the per-platform engine
// Failing or missing scenes write <name>.actual.png (+ .diff.png) to tests/visual/diff-real/.
import './visual/lib/empty-upstream-env.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {allBaselineNames} from './visual/lib/harness.mjs';
import {installRealCaptureFontFreeze} from './visual/lib/real-capture-freeze.mjs';
import {
  REPO_ROOT,
  THEMES,
  VIEWPORT,
  VISUAL_SCENES,
  captureRealScenePng,
  installRealControlUi,
  launchRealBrowser,
  realBaselinePlatform,
  resolveRealEngine,
  startRealUiServer,
} from './visual/lib/real-harness.mjs';
import {comparePng, decodePng} from './visual/lib/png-diff.mjs';
import {ENV_PANEL_MARKER, ignoreBoxesFor, maskIgnoredBoxes} from './visual/lib/real-ignore-boxes.mjs';

const REAL_BASELINE_ROOT = path.join(REPO_ROOT, 'tests/visual/real-baseline');
const BASELINE_PLATFORMS = Object.freeze(['linux', 'win32']);
const PLATFORM = realBaselinePlatform();
// A core built with the frosted-glass sheet (cle-core ui/src/styles/boot/990-glass.css) looks
// different on purpose, while the released core pinned here still has the old look. The set is
// picked from the Control UI under test, so both are compared strictly.
const GLASS_SUFFIX = '-glass';
const GLASS_MARKER = '--glass-radius-sheet';
// 五个模式各自的气泡色和白天雾色（cle-core#1685）。已发布内核还没有，两种内核要同时能比，
// 所以变了样的场景单放一套，没变的沿用 -glass。发布内核带上它以后并回 -glass、删掉这一套。
const MODES_SUFFIX = '-modes';
const MODES_MARKER = '--glass-reply';
const MODES_DIRS = BASELINE_PLATFORMS.map((platform) => `${platform}${MODES_SUFFIX}`);
const BASELINE_DIRS = Object.freeze(BASELINE_PLATFORMS.flatMap((p) => [p, `${p}${GLASS_SUFFIX}`]));

function assetsInclude(controlUiDir, marker) {
  const assets = path.join(controlUiDir, 'assets');
  return fs.readdirSync(assets).some((f) => /\.(css|js)$/.test(f) && fs.readFileSync(path.join(assets, f), 'utf8').includes(marker));
}
const REAL_DIFF_DIR = path.join(REPO_ROOT, 'tests/visual/diff-real');
const MAX_DIFF_PERCENT = 0.1;

const IN_CI = Boolean(process.env.CI || process.env.GITHUB_ACTIONS);
const UPDATE_REQUESTED = process.env.PINKIE_VISUAL_UPDATE === '1';
const UPDATE_MODE = UPDATE_REQUESTED && !IN_CI;
const REPEAT_COUNT = Math.max(1, Number.parseInt(process.env.PINKIE_VISUAL_REPEAT || '1', 10) || 1);
const REPORT_DIFFS = process.env.PINKIE_VISUAL_REPORT === '1';
const HAS_PLATFORM_BASELINES = BASELINE_PLATFORMS.includes(PLATFORM);

function diffBox(a, b) {
  if (a.width !== b.width || a.height !== b.height) return `size ${a.width}x${a.height} vs ${b.width}x${b.height}`;
  let minX = Infinity, minY = Infinity, maxX = -1, maxY = -1;
  for (let y = 0; y < a.height; y += 1) {
    for (let x = 0; x < a.width; x += 1) {
      const i = (y * a.width + x) * 4;
      if (a.data[i] !== b.data[i] || a.data[i + 1] !== b.data[i + 1] || a.data[i + 2] !== b.data[i + 2] || a.data[i + 3] !== b.data[i + 3]) {
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
  }
  return maxX < 0 ? 'no pixels' : `box x=${minX}..${maxX} y=${minY}..${maxY}`;
}

function writeActual(name, png, diffPng) {
  fs.mkdirSync(REAL_DIFF_DIR, {recursive: true});
  fs.writeFileSync(path.join(REAL_DIFF_DIR, `${name}.actual.png`), png);
  if (diffPng) fs.writeFileSync(path.join(REAL_DIFF_DIR, `${name}.diff.png`), diffPng);
}

test('real-page visual update mode is never honoured under CI', () => {
  assert.ok(
    !(UPDATE_REQUESTED && IN_CI),
    'PINKIE_VISUAL_UPDATE=1 is set under CI; real-page baselines must be compared, never rewritten or skipped, in CI',
  );
});

test('real-page visual baseline inventory covers all 12 scenes x 2 themes (24 PNGs) per platform', () => {
  // M5-2: keep the required coverage independent of the capture loop. A repeated
  // scene or theme can still produce 24 names while silently losing a screen.
  const requiredScenes = [
    'home-chat', 'home-project', 'home-thinking', 'home-learning', 'home-unrestricted',
    'sidebar-expanded', 'sidebar-collapsed', 'model-picker', 'settings', 'study-desk',
    'metre-board', 'long-conversation',
  ];
  const expected = allBaselineNames();
  assert.equal(expected.length, 24, 'expected 12 scenes x 2 themes = 24 real-page baselines');
  assert.deepEqual([...expected].sort(), requiredScenes.flatMap((id) => [`${id}-day`, `${id}-night`]).sort());
  assert.deepEqual([VIEWPORT.width, VIEWPORT.height], [1280, 800], 'real-page baseline viewport changed');
  const missing = [];
  for (const platform of BASELINE_DIRS) {
    if (UPDATE_MODE && platform.replace(GLASS_SUFFIX, '') === PLATFORM) continue; // being regenerated by this very run
    const dir = path.join(REAL_BASELINE_ROOT, platform);
    for (const name of expected) {
      const p = path.join(dir, `${name}.png`);
      const entry = fs.lstatSync(p, {throwIfNoEntry: false});
      if (!entry || entry.size === 0) {
        missing.push(`${platform}/${name}`);
        continue;
      }
      // A symlink can become plain link text on a checkout with core.symlinks=false.
      assert.ok(entry.isFile(), `${platform}/${name}.png must be a regular file`);
      // The render test below only compares the current platform's screenshots.
      const {width, height} = decodePng(fs.readFileSync(p));
      assert.equal(width, VIEWPORT.width, `${platform}/${name}.png width mismatch`);
      assert.equal(height, VIEWPORT.height, `${platform}/${name}.png height mismatch`);
    }
    const extra = fs.existsSync(dir)
      ? fs.readdirSync(dir).filter((f) => f.endsWith('.png') && !expected.includes(f.slice(0, -4)))
      : [];
    assert.deepEqual(extra, [], `unexpected files in tests/visual/real-baseline/${platform}/: ${extra.join(', ')}`);
  }
  for (const platform of MODES_DIRS) {
    const files = fs.readdirSync(path.join(REAL_BASELINE_ROOT, platform)).sort();
    assert.deepEqual(files, fs.readdirSync(path.join(REAL_BASELINE_ROOT, MODES_DIRS[0])).sort(), `${platform}/ must hold the same scenes on every platform`);
    assert.deepEqual(files.filter((f) => !expected.includes(f.replace(/\.png$/, ''))), [], `unexpected files in ${platform}/`);
    for (const file of files) {
      const {width, height} = decodePng(fs.readFileSync(path.join(REAL_BASELINE_ROOT, platform, file)));
      assert.deepEqual([width, height], [VIEWPORT.width, VIEWPORT.height], `${platform}/${file} size mismatch`);
    }
  }
  assert.deepEqual(missing, [], `missing real-page visual baselines in tests/visual/real-baseline/: ${missing.join(', ')}`);
  const stray = fs.existsSync(REAL_BASELINE_ROOT)
    ? fs.readdirSync(REAL_BASELINE_ROOT).filter((f) => ![...BASELINE_DIRS, ...MODES_DIRS].includes(f))
    : [];
  assert.deepEqual(stray, [], `tests/visual/real-baseline/ may only contain ${[...BASELINE_DIRS, ...MODES_DIRS].join(', ')}: ${stray.join(', ')}`);
});

test('real-page visual scenes render deterministically on real Control UI and stay within 0.1% diff', {
  skip: HAS_PLATFORM_BASELINES ? false : `no real-page baseline set for ${PLATFORM} (only ${BASELINE_PLATFORMS.join(', ')})`,
}, async (t) => {
  const installed = installRealControlUi({repoRoot: REPO_ROOT});
  let server = null;
  let browser = null;
  // Cleanup is registered before anything can fail: when the browser cannot
  // launch (e.g. the pinned headless shell is missing), the fake server must
  // still close, or node never exits and the CI job hangs until its timeout.
  t.after(async () => {
    try { await browser?.close(); }
    finally {
      try { await server?.close(); }
      finally { installed.cleanup(); }
    }
  });
  const envPanel = assetsInclude(installed.controlUiDir, ENV_PANEL_MARKER);
  const dirName = assetsInclude(installed.controlUiDir, GLASS_MARKER) ? `${PLATFORM}${GLASS_SUFFIX}` : PLATFORM;
  const baselineDir = path.join(REAL_BASELINE_ROOT, dirName);
  const modesDir = assetsInclude(installed.controlUiDir, MODES_MARKER) ? path.join(REAL_BASELINE_ROOT, `${PLATFORM}${MODES_SUFFIX}`) : null;
  server = await startRealUiServer({controlUiDir: installed.controlUiDir, repoRoot: REPO_ROOT, runDir: installed.runDir});
  browser = await launchRealBrowser();
  // Fonts still loading after settle used to consume the screenshot's own 30s
  // budget (real-scene home-learning-night, run 45748757225). Settle them first.
  installRealCaptureFontFreeze(browser);
  const summary = [];

  if (UPDATE_MODE) {
    fs.mkdirSync(modesDir || baselineDir, {recursive: true});
  }

  for (const scene of VISUAL_SCENES) {
    for (const theme of THEMES) {
      const name = `${scene.id}-${theme}`;
      await t.test(`real-scene ${name}`, async () => {
        const captures = [];
        for (let i = 0; i < REPEAT_COUNT; i += 1) {
          const {png, pageErrors, failedRequests} = await captureRealScenePng(browser, server.origin, scene.id, theme);
          assert.deepEqual(pageErrors, [], `${name} run ${i + 1} had pageerror: ${pageErrors.join('; ')}`);
          assert.deepEqual(failedRequests, [], `${name} run ${i + 1} had failed requests: ${failedRequests.join('; ')}`);
          const decoded = decodePng(png);
          assert.equal(decoded.width, VIEWPORT.width, `${name} width mismatch`);
          assert.equal(decoded.height, VIEWPORT.height, `${name} height mismatch`);
          captures.push({png, decoded});
        }

        // Determinism check: repeated captures on the same host must be 0 px different
        for (let i = 1; i < captures.length; i += 1) {
          const repeatDiff = comparePng(captures[0].png, captures[i].png, {channelTolerance: 0});
          if (repeatDiff.diffPixels) {
            writeActual(`${name}.run1`, captures[0].png);
            writeActual(`${name}.run${i + 1}`, captures[i].png, repeatDiff.diffPngBuffer);
          }
          assert.equal(
            repeatDiff.diffPixels,
            0,
            `${name} non-deterministic real render: run 1 vs run ${i + 1} differed by ${repeatDiff.diffPixels} px (${repeatDiff.diffPercent.toFixed(4)}%) in ${diffBox(captures[0].decoded, captures[i].decoded)}`,
          );
        }

        const modesPath = modesDir && path.join(modesDir, `${name}.png`);
        const baselinePath = modesPath && fs.existsSync(modesPath) ? modesPath : path.join(baselineDir, `${name}.png`);
        if (UPDATE_MODE) {
          const same = modesPath && comparePng(captures[0].png, fs.readFileSync(path.join(baselineDir, `${name}.png`)), {channelTolerance: 0}).diffPixels === 0;
          if (!same) fs.writeFileSync(modesPath || baselinePath, captures[0].png);
          summary.push({name, status: 'updated', bytes: captures[0].png.length});
          return;
        }

        if (!fs.existsSync(baselinePath)) {
          writeActual(name, captures[0].png);
          assert.fail(`missing real baseline file: tests/visual/real-baseline/${dirName}/${name}.png (capture written to tests/visual/diff-real/)`);
        }
        const baselineBuf = fs.readFileSync(baselinePath);
        // 临时忽略框（见 real-ignore-boxes.mjs）
        const boxes = ignoreBoxesFor(scene.id, {envPanel});
        const compared = boxes.length ? maskIgnoredBoxes(captures[0].decoded, decodePng(baselineBuf), boxes) ?? captures[0].png : captures[0].png;
        const diff = comparePng(compared, baselineBuf, {channelTolerance: 0});
        summary.push({name, diffPixels: diff.diffPixels, diffPercent: Number(diff.diffPercent.toFixed(4)), ignoredBoxes: boxes.length});

        if (diff.diffPercent > MAX_DIFF_PERCENT) {
          writeActual(name, captures[0].png, diff.diffPngBuffer);
          assert.fail(
            `${name} real-page visual diff ${diff.diffPercent.toFixed(4)}% (${diff.diffPixels}/${diff.totalPixels} px) exceeds ${MAX_DIFF_PERCENT}% limit (${dirName} baseline) in ${diffBox(captures[0].decoded, decodePng(baselineBuf))}`,
          );
        }
      });
    }
  }

  if (REPORT_DIFFS) {
    console.log('[real-visual-baseline-report]', JSON.stringify({
      platform: PLATFORM,
      baselines: dirName,
      openclawVersion: installed.version,
      engine: resolveRealEngine(),
      browserVersion: browser.version(),
      repeat: REPEAT_COUNT,
      update: UPDATE_MODE,
      scenes: summary,
    }));
  }
});
