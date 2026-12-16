// 协调者 11-27 10:18（B85 走查发现）：网关回的 sessions.usage 缺 sessions 时，原生用量页 render 读
// this.usageResult?.sessions.length（可选链只护到 usageResult）报 TypeError reading 'length'，页面一直停在「加载中」。
// 修法在 ui/injections/laolao-metre-usage.js 的 guardUsagePage：原生 willUpdate 之后把缺的 sessions 补成 []，页面走它自己的空状态。
// 这里在真实安装的 OpenClaw Control UI + 碧琪注入上打开 /usage；隔离假网关对 sessions.usage / usage.cost 本来就回 {}，正好是缺字段的样子。
// 只有真实正例页面确认由旧注入护栏接管，才用 Pinkie.metreUsageGuardOff 做原反例；原生护栏由 Core 自己的负例覆盖。
// L111（内核 job 提速）：原来两条各死等 2.5s 再量；改成等到各自的结果真出现（正例：sessions 已补成 [] 且原生空状态出来；
// 反例：页面报出 TypeError reading 'length'），最多 15s，等不到也照样往下量，由原断言报错。断言一条没改。
// cle-core#742 删掉了 Metre 下的「从日期范围开始」标题（去说明文字），所以正例按空状态节点判，标题新旧文案都接受；
// 这样本测试在旧内核和新内核上都能过，不必回退 #742 的文案删除。
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  REPO_ROOT,
  installRealControlUi,
  launchRealBrowser,
  openRealScenePage,
  startRealUiServer,
} from './visual/lib/real-harness.mjs';

const withoutGuard = () => {
  const ns = (window.Pinkie = window.Pinkie || {});
  ns.metreUsageGuardOff = true;
};

const LENGTH_ERROR = /reading 'length'/;
const lengthError = (errors) => errors.filter((e) => LENGTH_ERROR.test(e));

// 正例要等的：用量结果到了、sessions 是数组、原生空状态节点出来了（按 DOM 判，标题新旧文案都接受）。
// #742 在 Metre 模式下不渲染 .usage-empty-state__title，但仍保留空状态卡片和刷新按钮。
const emptyStateShown = (page) => page.waitForFunction(() => {
  const el = document.querySelector('openclaw-usage-page');
  return Boolean(el?.usageResult) && Array.isArray(el.usageResult.sessions)
    && Boolean(el.querySelector('.usage-empty-state .usage-empty-state__actions button'));
}, null, {timeout: 15_000});

// 反例要等的：页面报出 TypeError reading 'length'。先看已经收到的（openRealScenePage 建页时就在收 pageerror），
// 没有再等下一条；查和挂监听在同一段同步代码里，中间漏不掉事件。
const lengthErrorThrown = async (page, pageErrors) => {
  if (lengthError(pageErrors.map((e) => String(e?.message || e))).length) return;
  await page.waitForEvent('pageerror', {predicate: (e) => LENGTH_ERROR.test(String(e?.message || e)), timeout: 15_000});
};

function classifyGuardOwner({entry, nativeDispose, legacyMarker}) {
  if (entry && !nativeDispose && legacyMarker === 'installed') return 'legacy';
  if (!entry && nativeDispose && legacyMarker === 'absent') return 'native';
  return 'unknown';
}

test('classifies only verified usage guard owners', () => {
  assert.equal(classifyGuardOwner({entry: true, nativeDispose: false, legacyMarker: 'installed'}), 'legacy');
  assert.equal(classifyGuardOwner({entry: false, nativeDispose: true, legacyMarker: 'absent'}), 'native');
  for (const evidence of [
    {entry: false, nativeDispose: false, legacyMarker: 'absent'},
    {entry: true, nativeDispose: false, legacyMarker: 'absent'},
    {entry: true, nativeDispose: true, legacyMarker: 'installed'},
    {entry: false, nativeDispose: true, legacyMarker: 'installed'},
    {entry: false, nativeDispose: true, legacyMarker: 'invalid'},
    {entry: false, nativeDispose: true, legacyMarker: 'unknown'},
  ]) {
    assert.equal(classifyGuardOwner(evidence), 'unknown');
  }
});

let ctx = null;
async function setup() {
  if (ctx) return ctx;
  let browser;
  try { browser = await launchRealBrowser(); } catch (error) { return {skip: `没有可用浏览器：${String(error?.message || error).slice(0, 120)}`}; }
  const installed = installRealControlUi({repoRoot: REPO_ROOT});
  const server = await startRealUiServer({controlUiDir: installed.controlUiDir, repoRoot: REPO_ROOT, runDir: installed.runDir});
  ctx = {browser, installed, server};
  return ctx;
}

test.after(async () => {
  if (!ctx) return;
  await ctx.browser.close().catch(() => {});
  await ctx.server.close().catch(() => {});
  ctx.installed.cleanup();
});

async function openUsage(t, initScript, settled) {
  const c = await setup();
  if (c.skip) { t.skip(c.skip); return null; }
  const {context, page, pageErrors} = await openRealScenePage(c.browser, c.server.origin, 'metre-board', 'day', initScript ? {initScript} : {});
  try {
    await page.evaluate(() => {
      const shell = document.querySelector('openclaw-app-shell');
      const nav = [shell, shell?.context].find((o) => typeof o?.navigate === 'function');
      if (nav) nav.navigate('usage');
      else { history.pushState({}, '', '/usage'); dispatchEvent(new PopStateEvent('popstate')); }
    });
    await page.waitForSelector('openclaw-usage-page', {timeout: 15_000});
    await settled(page, pageErrors).catch((error) => t.diagnostic(`等待没等到，照样量：${String(error?.message || error).slice(0, 200)}`));
    const state = await page.evaluate(() => {
      const el = document.querySelector('openclaw-usage-page');
      const bridge = window.Pinkie?.metreUsage;
      const prototype = el && Object.getPrototypeOf(el);
      const legacyMarker = !prototype ? 'unknown' : !Object.hasOwn(prototype, '__pkUsageGuard')
        ? 'absent' : prototype.__pkUsageGuard === true ? 'installed' : 'invalid';
      return {
        path: location.pathname,
        loading: Boolean(el?.usageLoading),
        sessionsIsArray: Array.isArray(el?.usageResult?.sessions),
        hasResult: Boolean(el?.usageResult),
        entry: typeof bridge?.guardUsagePage === 'function',
        nativeDispose: typeof bridge?.dispose === 'function',
        legacyMarker,
        emptyState: Boolean(el?.querySelector('.usage-empty-state .usage-empty-state__actions button')),
        text: (el?.textContent || '').replace(/\s+/g, ' ').slice(0, 400),
      };
    });
    return {state, errors: pageErrors.map((e) => String(e?.message || e))};
  } finally {
    await context.close();
  }
}

test('网关回的 sessions.usage 缺 sessions：用量页不报错，走原生空状态（按 DOM，不写死标题文案）', async (t) => {
  const r = await openUsage(t, null, emptyStateShown);
  if (!r) return;
  t.diagnostic(JSON.stringify(r));
  assert.equal(r.state.path, '/usage');
  assert.deepEqual(lengthError(r.errors), [], '不该再报 TypeError reading length');
  assert.ok(r.state.hasResult && r.state.sessionsIsArray, '缺的 sessions 应补成 []');
  assert.ok(r.state.emptyState, '应显示原生空状态（刷新按钮仍可见）');
  const owner = classifyGuardOwner(r.state);
  assert.notEqual(owner, 'unknown', '无法从真实用量页确认护栏归属：' + JSON.stringify({
    entry: r.state.entry, nativeDispose: r.state.nativeDispose, legacyMarker: r.state.legacyMarker,
  }));
  await t.test('反例：只关护栏（Pinkie.metreUsageGuardOff）时，同样的回包让用量页报 TypeError reading length', async (negative) => {
    if (owner === 'native') {
      negative.skip('原生护栏不读旧开关；Core 的 usage-page-missing-sessions.test.ts 验其两条负例。');
      return;
    }
    const negativeResult = await openUsage(negative, withoutGuard, lengthErrorThrown);
    if (!negativeResult) return;
    negative.diagnostic(JSON.stringify(negativeResult));
    assert.equal(negativeResult.state.path, '/usage');
    assert.ok(lengthError(negativeResult.errors).length > 0, `反例应报 TypeError reading length：${JSON.stringify(negativeResult.errors).slice(0, 300)}`);
    assert.equal(negativeResult.state.sessionsIsArray, false, '反例里 sessions 不该被补');
    assert.equal(negativeResult.state.entry, true, '反例只关护栏，laolao-metre-usage.js 其余部分照旧装上');
  });
});
