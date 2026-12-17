#!/usr/bin/env node
// 轨 B：apps/metre-web 专项截图验收（K8-3 PR-5）。
// 契约见 briefs/cle-core-1120/K8-3-FRONTEND-DESIGN.md §5.1–§5.3：
//   node tools/pr-shots/metre-web-suite.mjs --out <dir> [--browser webkit|chromium]
//     [--base-url <url>] [--dist <dir>] [--dry-run] [--scenarios <id1,id2>] [--repeat <n>]
// 隔离纪律：只连 127.0.0.1 的随机空闲端口（listen(0)），显式拒绝正式网关 18789；
// 临时状态目录放在 os.tmpdir()，结束时清理；绝不触碰正式 App、~/.openclaw 或用户会话。
// 产出：PNG + shots.jsonl（name/file/os/browser/width/height/bytes/sha256）+ report.json。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';

export const FROZEN_TIME_MS = Date.parse('2026-12-01T09:00:00.000Z');
export const THEMES = Object.freeze(['day', 'night']);
export const VIEWPORTS = Object.freeze({
  wide: Object.freeze({width: 1440, height: 900}),
  compact: Object.freeze({width: 1024, height: 700}),
  narrow: Object.freeze({width: 820, height: 1180}),
});
export const FORBIDDEN_PORT = 18789;
export const BROWSERS = Object.freeze(['webkit', 'chromium']);
export const REPORT_SCHEMA = 'metre-web-suite/1';
export const SHOT_KEYS = Object.freeze(['name', 'file', 'os', 'browser', 'width', 'height', 'bytes', 'sha256']);
export const BASE_CHECKS = Object.freeze(['pageErrors=0', 'failedRequests=0', 'brandLeaks=0', 'minContrastRatio>=4.5']);
export const FORBIDDEN_BRAND_PATTERNS = Object.freeze(
  ['T3', 'OpenClaw', 'OpenMaus', 'Artifacts'].map((word) => new RegExp(`\\b${word}\\b`, 'i')),
);

const scenario = (id, title, extra = [], narrow = false) => Object.freeze({
  id,
  title,
  narrow,
  checks: Object.freeze([...BASE_CHECKS, ...extra]),
});

// §5.3 的 12 个核心验收场景，顺序即交图顺序；标 narrow 者加拍 820×1180。
export const SCENARIOS = Object.freeze([
  scenario('mw-home-recap', '空态首页 + 像素 M + 52px 月回顾顶栏 + 音乐厅舞台', ['stageHeight>=180', 'recapStageOverlapPx=0']),
  scenario('mw-timeline-stream', '长对话 + 思考块 + 工具调用 + 命令输出 + 换记录分隔条 + 回到底部'),
  scenario('mw-tempo-chip', '底栏 Andante 静息 / 悬停 / 展开 + 思考档位 Popover', ['arrowLeft>textRight', 'clipped=false']),
  scenario('mw-engine-menu-esc', '引擎菜单打开态 vs Esc 关闭态', ['menuOpenAfterEsc=false', 'focusReturnedToChip=true', 'drawerOrBoardTriggered=false'], true),
  scenario('mw-approval-queue', '审批 Modal（主卡 + 排队 + 子会话上浮）+ 底栏权限托盘'),
  scenario('mw-ask-user', 'ask_user 单选 / 多选 + 自填框 + 稍后再答 / 跳过'),
  scenario('mw-split-board', '主对话 + 右侧总谱（1440 停靠 / 820 浮层）', ['navToggleHit=true@820x1180'], true),
  scenario('mw-ensemble-all', '独立全部会话看板（超 12 行 + sessions.usage 详情）', ['columnsAligned=true'], true),
  scenario('mw-side-by-side', '并排答双栏流式完成态 + 留下这一边 / 都不留'),
  scenario('mw-diff-panel', '右侧差异审阅文件树 + 代码差异视图'),
  scenario('mw-offline-recover', '断线离线横幅 + 断线前在奏 + 写按钮禁用态'),
  scenario('mw-lock-curtain', 'Metre 锁屏幕布 + 密码框 + 冷却提示'),
]);

const SCENARIO_BY_ID = new Map(SCENARIOS.map((item) => [item.id, item]));

function isFlagLike(value) {
  return typeof value === 'string' && value.startsWith('--');
}

// 端口守卫：正式网关 18789 一律拒绝；只接受 1–65535 的整数。
export function assertSafePort(port) {
  const value = typeof port === 'string' && port.trim() !== '' ? Number(port) : port;
  if (!Number.isInteger(value) || value < 1 || value > 65535) {
    throw new Error(`端口不合法：${String(port)}（只接受 1–65535 的整数）`);
  }
  if (value === FORBIDDEN_PORT) {
    throw new Error(`拒绝连接正式网关端口 ${FORBIDDEN_PORT}：截图与回归只许用 127.0.0.1 的随机空闲端口`);
  }
  return value;
}

// 地址守卫：只放行 http/https，显式拒绝 18789（含 localhost / 127.0.0.1 各种写法）。
export function assertSafeBaseUrl(value) {
  let url;
  try {
    url = new URL(String(value));
  } catch {
    throw new Error(`--base-url 不是合法 URL：${String(value)}`);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error(`拒绝非 http/https 协议：${url.protocol}//（截图只连本地静态预览）`);
  }
  if (!url.hostname) throw new Error(`--base-url 缺少主机名：${String(value)}`);
  const port = url.port ? Number(url.port) : (url.protocol === 'https:' ? 443 : 80);
  if (port === FORBIDDEN_PORT) {
    throw new Error(`拒绝连接正式网关端口 ${FORBIDDEN_PORT}：${url.href}`);
  }
  return url;
}

function parseRepeat(value) {
  const repeat = Number(value);
  if (!Number.isInteger(repeat) || repeat < 1 || repeat > 20) {
    throw new Error(`--repeat 必须是 1–20 的整数，收到：${String(value)}`);
  }
  return repeat;
}

function parseScenarioList(value) {
  const ids = String(value).split(',').map((id) => id.trim()).filter(Boolean);
  if (ids.length === 0) throw new Error('--scenarios 至少要给一个场景 ID');
  const picked = [];
  for (const id of ids) {
    if (!SCENARIO_BY_ID.has(id)) {
      throw new Error(`未知场景：${id}（可选：${SCENARIOS.map((item) => item.id).join(', ')}）`);
    }
    if (!picked.includes(id)) picked.push(id);
  }
  return picked;
}

// 标准 CLI 解析。platform 默认取 process.platform，方便单测传入 darwin/linux/win32。
export function parseCliArgs(argv = [], platform = process.platform, env = process.env) {
  const options = {
    out: null, browser: null, baseUrl: null, dist: null,
    dryRun: false, scenarios: null, repeat: 1, help: false,
  };
  const take = (flag, inline, args, index) => {
    if (inline !== undefined) return inline;
    const value = args[index + 1];
    if (value === undefined || isFlagLike(value)) throw new Error(`${flag} 需要一个值`);
    return value;
  };
  const args = [...argv];
  for (let i = 0; i < args.length; i += 1) {
    let arg = args[i];
    let inline;
    if (arg.startsWith('--') && arg.includes('=')) {
      const eq = arg.indexOf('=');
      inline = arg.slice(eq + 1);
      arg = arg.slice(0, eq);
    }
    switch (arg) {
      case '--out':
        options.out = take('--out', inline, args, i);
        if (inline === undefined) i += 1;
        break;
      case '--browser':
        options.browser = take('--browser', inline, args, i);
        if (inline === undefined) i += 1;
        break;
      case '--base-url':
        options.baseUrl = take('--base-url', inline, args, i);
        if (inline === undefined) i += 1;
        break;
      case '--dist':
        options.dist = take('--dist', inline, args, i);
        if (inline === undefined) i += 1;
        break;
      case '--scenarios':
        options.scenarios = parseScenarioList(take('--scenarios', inline, args, i));
        if (inline === undefined) i += 1;
        break;
      case '--repeat':
        options.repeat = parseRepeat(take('--repeat', inline, args, i));
        if (inline === undefined) i += 1;
        break;
      case '--dry-run':
        if (inline !== undefined) throw new Error('--dry-run 不接受值');
        options.dryRun = true;
        break;
      case '--help':
      case '-h':
        options.help = true;
        break;
      default:
        throw new Error(`未知参数：${arg}`);
    }
  }
  const platformName = platform || process.platform;
  const browser = options.browser ?? (platformName === 'darwin' ? 'webkit' : 'chromium');
  if (!BROWSERS.includes(browser)) {
    throw new Error(`--browser 只支持 ${BROWSERS.join(' / ')}，收到：${browser}`);
  }
  if (!options.help && !options.out) throw new Error('缺少 --out <目录>');
  if (options.baseUrl) {
    assertSafeBaseUrl(options.baseUrl);
  } else {
    const envUrl = env?.PINKIE_METRE_WEB_BASE_URL || env?.PINKIE_SHOTS_BASE_URL;
    if (envUrl) {
      assertSafeBaseUrl(envUrl);
      options.baseUrl = envUrl;
    }
  }
  options.out = options.out ? path.resolve(options.out) : null;
  options.dist = options.dist ? path.resolve(options.dist) : null;
  options.browser = browser;
  options.platform = platformName;
  return options;
}

// 严格产出 ?scenario=<id>&theme=day|night&reducedMotion=0|1&highContrast=0|1。
export function buildScenarioUrl(baseUrl, {scenario: scenarioId, theme, reducedMotion = false, highContrast = false} = {}) {
  if (!SCENARIO_BY_ID.has(scenarioId)) throw new Error(`未知场景：${String(scenarioId)}`);
  if (!THEMES.includes(theme)) throw new Error(`未知主题：${String(theme)}（只支持 ${THEMES.join(' / ')}）`);
  const url = assertSafeBaseUrl(baseUrl);
  url.hash = '';
  url.search = '';
  const params = new URLSearchParams();
  params.set('scenario', scenarioId);
  params.set('theme', theme);
  params.set('reducedMotion', reducedMotion ? '1' : '0');
  params.set('highContrast', highContrast ? '1' : '0');
  url.search = params.toString();
  return url.href;
}

function resolveScenarios(list) {
  if (list == null) return SCENARIOS;
  if (!Array.isArray(list)) throw new Error('scenarios 必须是数组');
  const picked = [];
  for (const item of list) {
    const id = typeof item === 'string' ? item : item?.id;
    const found = SCENARIO_BY_ID.get(id);
    if (!found) throw new Error(`未知场景：${String(id)}`);
    if (!picked.includes(found)) picked.push(found);
  }
  if (picked.length === 0) throw new Error('至少选择一个场景');
  return picked;
}

function resolveThemes(list) {
  if (list == null) return THEMES;
  if (!Array.isArray(list) || list.length === 0) throw new Error('themes 必须是非空数组');
  const picked = [];
  for (const theme of list) {
    if (!THEMES.includes(theme)) throw new Error(`未知主题：${String(theme)}`);
    if (!picked.includes(theme)) picked.push(theme);
  }
  return picked;
}

// 完整拍摄矩阵：全量 12 场景 → (12×2 + 3) × 2 = 54。
export function buildShotPlan({scenarios = SCENARIOS, themes = THEMES} = {}) {
  const pickedScenarios = resolveScenarios(scenarios);
  const pickedThemes = resolveThemes(themes);
  const plan = [];
  for (const theme of pickedThemes) {
    for (const item of pickedScenarios) {
      const viewportKeys = item.narrow ? ['wide', 'compact', 'narrow'] : ['wide', 'compact'];
      for (const viewportKey of viewportKeys) {
        const viewport = VIEWPORTS[viewportKey];
        const name = `${item.id}-${theme}-${viewportKey}`;
        plan.push({
          name,
          file: `${name}.png`,
          scenario: item.id,
          width: viewport.width,
          height: viewport.height,
          theme,
          viewportKey,
          checks: [...item.checks],
        });
      }
    }
  }
  return plan;
}

// shots.jsonl 的 8 个必填键，sha256 由 PNG 字节算出。
export function formatShotRecord({name, file, os: platform = process.platform, browser, width, height, pngBuffer} = {}) {
  if (typeof name !== 'string' || !name) throw new Error('截图记录缺少 name');
  if (typeof file !== 'string' || !file) throw new Error('截图记录缺少 file');
  if (typeof browser !== 'string' || !browser) throw new Error('截图记录缺少 browser');
  if (!Number.isInteger(width) || !Number.isInteger(height)) throw new Error('截图记录缺少宽高');
  if (!Buffer.isBuffer(pngBuffer)) throw new Error('截图记录需要 pngBuffer');
  return {
    name,
    file,
    os: platform,
    browser,
    width,
    height,
    bytes: pngBuffer.length,
    sha256: crypto.createHash('sha256').update(pngBuffer).digest('hex'),
  };
}

// 扫描可见文本里的第三方字标；词边界避免 T30 / OpenClawed / ArtifactsPanel 误伤。
export function scanBrandLeaks(text) {
  if (typeof text !== 'string' || !text) return [];
  const leaks = [];
  for (const pattern of FORBIDDEN_BRAND_PATTERNS) {
    const match = pattern.exec(text);
    if (match) leaks.push({name: match[0], match: match[0], index: match.index});
  }
  return leaks;
}

function metricCount(value) {
  if (Array.isArray(value)) return value.length;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  return null;
}

function failTempoGeometry(m, fail) {
  if (!Number.isFinite(m.arrowLeft) || !Number.isFinite(m.textRight)) {
    fail('arrowLeft', '#839 缺少同一可见节奏胶囊内的箭头或文字坐标');
  } else if (m.arrowLeft <= m.textRight) {
    fail('arrowLeft', `#839 箭头左缘必须严格大于文本右缘，实际 ${String(m.arrowLeft)} <= ${String(m.textRight)}`);
  }
  if (m.clipped !== false) fail('clipped', `#839 箭头必须零裁切，实际 clipped=${String(m.clipped)}`);
}

// 纯函数：把页面采集到的指标折算成自动断言。返回 {ok, failures}。
export function evaluateDomMetrics(scenarioId, metrics = {}, {width, theme} = {}) {
  const m = metrics && typeof metrics === 'object' ? metrics : {};
  const failures = [];
  const fail = (key, message) => failures.push(`${scenarioId}[${theme ?? '?'} ${width ?? '?'}px] ${key}: ${message}`);
  const expectZero = (key) => {
    const count = metricCount(m[key]);
    if (count === null) fail(key, '缺少指标（必须为 0）');
    else if (count !== 0) fail(key, `期望 0，实际 ${count}`);
  };
  expectZero('pageErrors');
  expectZero('failedRequests');
  if (Array.isArray(m.brandLeaks) || typeof m.brandLeaks === 'number') {
    expectZero('brandLeaks');
  } else if (typeof m.visibleText === 'string') {
    const leaks = scanBrandLeaks(m.visibleText);
    if (leaks.length !== 0) fail('brandLeaks', `可见文本命中第三方字标：${leaks.map((leak) => leak.name).join(', ')}`);
  } else {
    fail('brandLeaks', '缺少指标（必须为 0）');
  }
  if (m.minContrastRatio !== undefined && m.minContrastRatio !== null) {
    const ratio = Number(m.minContrastRatio);
    if (!Number.isFinite(ratio) || ratio < 4.5) fail('minContrastRatio', `期望 >= 4.5，实际 ${String(m.minContrastRatio)}`);
  }
  if (scenarioId === 'mw-home-recap') {
    if (!(typeof m.stageHeight === 'number' && m.stageHeight >= 180)) {
      fail('stageHeight', `舞台净高期望 >= 180，实际 ${String(m.stageHeight)}`);
    }
    if (m.recapStageOverlapPx !== 0) {
      fail('recapStageOverlapPx', `月回顾卡遮挡舞台期望 0，实际 ${String(m.recapStageOverlapPx)}`);
    }
  }
  if (scenarioId === 'mw-tempo-chip') failTempoGeometry(m, fail);
  if (scenarioId === 'mw-engine-menu-esc') {
    if (m.menuOpenAfterEsc !== false) fail('menuOpenAfterEsc', `#842 按 Esc 后菜单必须关闭，实际 ${String(m.menuOpenAfterEsc)}`);
    if (m.focusReturnedToChip !== true) fail('focusReturnedToChip', `#842 焦点必须回到芯片，实际 ${String(m.focusReturnedToChip)}`);
    if (m.drawerOrBoardTriggered !== false) fail('drawerOrBoardTriggered', `#842 不得触发抽屉/总谱，实际 ${String(m.drawerOrBoardTriggered)}`);
  }
  if (scenarioId === 'mw-split-board' && Number(width) === VIEWPORTS.narrow.width) {
    if (m.navToggleHit !== true) fail('navToggleHit', `#834 820px 下 .topbar-nav-toggle 必须被 elementFromPoint 命中，实际 ${String(m.navToggleHit)}`);
  }
  return {ok: failures.length === 0, failures};
}

// repeat > 1 的抖动检测：所有重复抓拍 sha256 必须完全一致。
export function evaluateRepeatDeterminism(shaList) {
  if (!Array.isArray(shaList) || shaList.length === 0) throw new Error('evaluateRepeatDeterminism 需要非空 sha 列表');
  const hashes = shaList.map((item) => (typeof item === 'string' ? item : item?.sha256));
  if (hashes.some((hash) => typeof hash !== 'string' || !/^[0-9a-f]{64}$/i.test(hash))) {
    throw new Error('evaluateRepeatDeterminism 收到非法 sha256');
  }
  const expected = hashes[0];
  const drift = hashes
    .map((sha256, index) => ({index, sha256}))
    .filter((item) => item.sha256 !== expected);
  return {ok: drift.length === 0, jitterCount: drift.length, expected, drift};
}

// 深层查询：优先用 root.querySelector，未命中则递归穿透所有 open shadowRoot（支持多层嵌套）。
// 纯函数、无外部依赖，既能被单测直接导入，也能通过 toString() 注入 page.evaluate。
export function querySelectorDeep(root, selector) {
  if (!root || typeof selector !== 'string' || !selector) return null;
  const direct = typeof root.querySelector === 'function' ? root.querySelector(selector) : null;
  if (direct) return direct;
  const seen = new Set();
  const scan = (scope) => {
    if (!scope || seen.has(scope)) return null;
    seen.add(scope);
    if (typeof scope.querySelector === 'function') {
      const hit = scope.querySelector(selector);
      if (hit) return hit;
    }
    // scope 自身是 shadow host 时，先查它自己的 open shadowRoot（如 tempo chip 内部）。
    if (scope.shadowRoot) {
      const own = scan(scope.shadowRoot);
      if (own) return own;
    }
    const elements = typeof scope.querySelectorAll === 'function'
      ? scope.querySelectorAll('*')
      : Array.from(scope.children || []);
    for (const element of elements) {
      if (!element || seen.has(element)) continue;
      if (element.shadowRoot) {
        const hit = scan(element.shadowRoot);
        if (hit) return hit;
      }
    }
    return null;
  };
  return scan(root);
}

// 命中穿透：从 root.elementFromPoint 出发，逐层钻入 shadowRoot.elementFromPoint 直到最深层。
export function elementFromPointDeep(root, x, y) {
  const scope = root ?? (typeof document !== 'undefined' ? document : null);
  if (!scope || typeof scope.elementFromPoint !== 'function') return null;
  const seen = new Set();
  let hit = scope.elementFromPoint(x, y);
  while (hit && !seen.has(hit) && hit.shadowRoot && typeof hit.shadowRoot.elementFromPoint === 'function') {
    seen.add(hit);
    const deeper = hit.shadowRoot.elementFromPoint(x, y);
    if (!deeper || deeper === hit) break;
    hit = deeper;
  }
  return hit ?? null;
}

// 焦点穿透：从 root.activeElement 出发，逐层钻入 shadowRoot.activeElement 找到真实焦点元素。
export function activeElementDeep(root) {
  const scope = root ?? (typeof document !== 'undefined' ? document : null);
  if (!scope) return null;
  const seen = new Set();
  let active = scope.activeElement ?? null;
  while (active && !seen.has(active)) {
    seen.add(active);
    const nested = active.shadowRoot?.activeElement;
    if (!nested || nested === active) break;
    active = nested;
  }
  return active;
}

// 单测直接导入上面三个函数；page.evaluate 注入它们的源码，保证浏览器内与单测是同一份逻辑。
const DEEP_HELPERS_SOURCE = [querySelectorDeep, elementFromPointDeep, activeElementDeep]
  .map((helper) => helper.toString())
  .join('\n');

const MIME_TYPES = Object.freeze({
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.ico': 'image/x-icon',
});

function sendText(res, status, body) {
  res.writeHead(status, {'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store'});
  res.end(body);
}

// 只读静态预览：127.0.0.1 + listen(0)，二次断言实际端口 !== 18789。
export async function startIsolatedStaticServer(distDir) {
  if (typeof distDir !== 'string' || !distDir.trim()) throw new Error('缺少 --dist 目录');
  const root = path.resolve(distDir);
  const stat = fs.statSync(root, {throwIfNoEntry: false});
  if (!stat?.isDirectory()) throw new Error(`静态预览目录不存在：${root}`);
  const realRoot = fs.realpathSync(root);
  const server = http.createServer((req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      sendText(res, 405, 'method not allowed');
      return;
    }
    let pathname;
    try {
      pathname = decodeURIComponent(new URL(req.url ?? '/', 'http://127.0.0.1').pathname);
    } catch {
      sendText(res, 400, 'bad request');
      return;
    }
    const normalizedPath = pathname === '/metre'
      ? '/'
      : pathname.startsWith('/metre/')
        ? pathname.slice('/metre'.length)
        : pathname;
    const relative = normalizedPath.replace(/^\/+/, '');
    let target = path.resolve(realRoot, relative || 'index.html');
    if (target !== realRoot && !target.startsWith(realRoot + path.sep)) {
      sendText(res, 403, 'forbidden');
      return;
    }
    let info = fs.statSync(target, {throwIfNoEntry: false});
    if (info?.isDirectory()) {
      target = path.join(target, 'index.html');
      info = fs.statSync(target, {throwIfNoEntry: false});
    }
    if (!info?.isFile()) {
      sendText(res, 404, 'not found');
      return;
    }
    let realTarget;
    try {
      realTarget = fs.realpathSync(target);
    } catch {
      sendText(res, 404, 'not found');
      return;
    }
    if (realTarget !== realRoot && !realTarget.startsWith(realRoot + path.sep)) {
      sendText(res, 403, 'forbidden');
      return;
    }
    res.writeHead(200, {
      'content-type': MIME_TYPES[path.extname(realTarget).toLowerCase()] ?? 'application/octet-stream',
      'content-length': info.size,
      'cache-control': 'no-store',
    });
    if (req.method === 'HEAD') res.end();
    else fs.createReadStream(realTarget).pipe(res);
  });
  server.on('clientError', (_error, socket) => socket.destroy());
  await new Promise((resolve, reject) => {
    const onError = (error) => {
      server.off('listening', onListening);
      reject(error);
    };
    const onListening = () => {
      server.off('error', onError);
      resolve();
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(0, '127.0.0.1');
  });
  const close = () => new Promise((resolve) => {
    if (!server.listening) {
      resolve();
      return;
    }
    server.close(() => resolve());
  });
  const address = server.address();
  try {
    if (!address || typeof address === 'string') throw new Error('静态预览服务器没有拿到地址');
    assertSafePort(address.port);
    if (address.address !== '127.0.0.1') throw new Error(`静态预览服务器必须绑定 127.0.0.1，实际 ${address.address}`);
  } catch (error) {
    await close();
    throw error;
  }
  return {origin: `http://127.0.0.1:${address.port}`, port: address.port, close};
}

// 冻结 Date 与 performance.now，消除时钟相位造成的假 diff。
export function freezeClockScript(timeMs = FROZEN_TIME_MS, {lockPerfClock = true} = {}) {
  return `(() => {
  const RealDate = Date;
  const FIXED = ${Number(timeMs)};
  class FrozenDate extends RealDate {
    constructor(...args) { if (args.length === 0) super(FIXED); else super(...args); }
    static now() { return FIXED; }
  }
  FrozenDate.parse = RealDate.parse;
  FrozenDate.UTC = RealDate.UTC;
  Object.defineProperty(globalThis, 'Date', {value: FrozenDate, configurable: true, writable: true});
  ${lockPerfClock ? "try { performance.now = () => 0; } catch { /* read-only clock */ }" : ''}
})();`;
}

function scenarioSelectors() {
  return {
    stage: ['[data-testid="metre-stage"]', '.metre-stage', '#metre-stage', '[data-metre-stage]', '.hall-stage'],
    recap: ['[data-testid="month-recap"]', '.metre-recap', '[data-metre-recap]', '.month-recap'],
    engineChip: ['[data-testid="engine-chip"]', '.pk-eng-chip', '[data-testid="engine-menu-trigger"]'],
    engineMenu: ['[data-testid="engine-menu"]', '.pk-eng-menu', '[role="menu"]'],
    drawer: ['[data-testid="engine-drawer"]', '.metre-drawer', '.engine-drawer'],
    board: ['[data-testid="metre-board"]', '.metre-board', '[data-metre-board]'],
    navToggle: ['.topbar-nav-toggle', '[data-testid="topbar-nav-toggle"]'],
  };
}

const PAGE_METRICS_FN = () => {
  const visible = (element) => {
    if (!element) return false;
    const rect = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    return rect.width > 0 && rect.height > 0 && style.display !== 'none'
      && style.visibility !== 'hidden' && Number(style.opacity) > 0;
  };
  const parseColor = (value) => {
    const match = String(value || '').match(/rgba?\(([^)]+)\)/i);
    if (!match) return null;
    const parts = match[1].split(/[,/\s]+/).filter(Boolean).map(Number);
    if (parts.length < 3 || parts.slice(0, 3).some((part) => !Number.isFinite(part))) return null;
    return [parts[0], parts[1], parts[2], parts[3] === undefined ? 1 : parts[3]];
  };
  const luminance = (rgb) => {
    const channel = (value) => {
      const c = value / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * channel(rgb[0]) + 0.7152 * channel(rgb[1]) + 0.0722 * channel(rgb[2]);
  };
  const ratio = (a, b) => {
    const la = luminance(a), lb = luminance(b);
    return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
  };
  // 背景回溯跨过 ShadowRoot 边界：普通 DOM 用 parentElement，到根时跳到 host 继续向上。
  const backgroundOf = (element) => {
    for (let node = element; node;) {
      const color = parseColor(getComputedStyle(node).backgroundColor);
      if (color && color[3] > 0.05) return color.slice(0, 3);
      node = node.parentElement || (typeof node.getRootNode === 'function' ? node.getRootNode()?.host : null) || null;
    }
    return [255, 255, 255];
  };
  // 收集 document 及所有 open shadowRoot，供文本遍历完整覆盖 Lit Shadow DOM。
  const collectRoots = (root) => {
    const roots = [];
    const seen = new Set();
    const visit = (scope) => {
      if (!scope || seen.has(scope)) return;
      seen.add(scope);
      roots.push(scope);
      const elements = typeof scope.querySelectorAll === 'function'
        ? scope.querySelectorAll('*')
        : Array.from(scope.children || []);
      for (const element of elements) {
        if (element?.shadowRoot) visit(element.shadowRoot);
      }
    };
    visit(root);
    return roots;
  };
  const rootNode = document.body ?? document.documentElement ?? document;
  let minContrastRatio = null;
  let samples = 0;
  const textParts = [];
  for (const scope of collectRoots(rootNode)) {
    if (typeof scope.querySelectorAll !== 'function') continue;
    const walker = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (!node.nodeValue || !node.nodeValue.trim()) continue;
      const element = node.parentElement || (node.parentNode?.host ?? null);
      if (!visible(element)) continue;
      if (samples < 600) {
        const fg = parseColor(getComputedStyle(element).color);
        if (fg) {
          const value = ratio(fg.slice(0, 3), backgroundOf(element));
          if (minContrastRatio === null || value < minContrastRatio) minContrastRatio = value;
          samples += 1;
        }
      }
      textParts.push(node.nodeValue.trim());
    }
  }
  return {minContrastRatio, visibleText: textParts.join(' '), textSamples: samples};
};

async function collectGenericMetrics(page) {
  return page.evaluate(PAGE_METRICS_FN);
}

// 把深层辅助函数源码注入页面，再执行评估函数：浏览器内与单测共用同一份逻辑。
async function evaluateDeep(page, fn, arg) {
  const payload = JSON.stringify(arg ?? null);
  const script = `(() => {\n${DEEP_HELPERS_SOURCE}\nreturn (${fn.toString()})(${payload});\n})()`;
  return page.evaluate(script);
}

// #839：只量同一个胶囊里的文字和箭头。把这个函数本身送到页面，单测也走同一条路径。
export function measureTempoChip(root) {
  const doc = root ?? document;
  const chipSelectors = ['[data-testid="tempo-chip"]', '.metre-tempo', '.pk-tempo-chip'];
  const pick = (scope, selectors) => {
    for (const selector of selectors) {
      const element = querySelectorDeep(scope, selector);
      if (element) return element;
    }
    return null;
  };
  const chip = pick(doc, chipSelectors);
  const label = pick(chip, ['[data-testid="tempo-label"]', '.metre-tempo__label', '.tempo-label']);
  const arrow = pick(chip, ['[data-testid="tempo-arrow"]', '.metre-tempo__arrow', '.tempo-arrow']);
  const view = doc.defaultView;
  const parentOf = (node) => node.assignedSlot ?? node.parentElement ?? node.getRootNode()?.host;
  const px = (width) => Number.parseFloat(width) || 0;
  const visibleRect = (element) => {
    if (!element) return null;
    const rect = element.getBoundingClientRect();
    if (!(rect.width > 0 && rect.height > 0)) return null;
    // 透明祖先不改变子节点的 opacity；跨 slot 和 open shadow 向上确认实际归属与可见性。
    let owned = false;
    let clipFrom = null;
    for (let node = element; node; node = parentOf(node)) {
      if (node === chip) owned = true;
      else if (!owned && chipSelectors.some((selector) => node.matches?.(selector))) return null;
      const style = view.getComputedStyle(node);
      // visibility 可被后代显式覆盖，看被测元素的最终计算值；祖先透明则仍不可见。
      if (node === element && (style.visibility === 'hidden' || style.visibility === 'collapse')) return null;
      if (style.display === 'none' || style.contentVisibility === 'hidden' || Number(style.opacity) === 0) return null;
      // 父容器可裁掉子节点，但子节点自己的 scrollWidth / clientWidth 仍会相等。
      const clipX = style.overflowX && style.overflowX !== 'visible';
      const clipY = style.overflowY && style.overflowY !== 'visible';
      if (node === clipFrom) clipFrom = null;
      if (!clipFrom && node !== element && (clipX || clipY)) {
        // 普通未缩放容器的 overflow 在 padding 边裁切；DOMRect 给的是边框外缘。
        const box = node.getBoundingClientRect();
        if (clipX && (rect.left < box.left + px(style.borderLeftWidth)
          || rect.right > box.right - px(style.borderRightWidth))) return null;
        if (clipY && (rect.top < box.top + px(style.borderTopWidth)
          || rect.bottom > box.bottom - px(style.borderBottomWidth))) return null;
      }
      // 绝对定位可越过与定位容器之间的静态包装；跨 slot 不依赖重定向后的 offsetParent。
      if (style.position === 'absolute') clipFrom = node.offsetParent;
      if (node.assignedSlot) clipFrom = null;
    }
    return owned ? rect : null;
  };
  const frame = visibleRect(chip);
  const text = visibleRect(label);
  const mark = visibleRect(arrow);
  if (!frame || !text || !mark) return {arrowLeft: null, textRight: null, clipped: true};

  const inside = (rect) => rect.left >= frame.left && rect.right <= frame.right
    && rect.top >= frame.top && rect.bottom <= frame.bottom;
  const sameLine = Math.max(text.top, mark.top) < Math.min(text.bottom, mark.bottom);
  const overflow = (element) => element.scrollWidth > element.clientWidth + 1
    || element.scrollHeight > element.clientHeight + 1;
  return {
    arrowLeft: mark.left,
    textRight: text.right,
    clipped: !inside(text) || !inside(mark) || !sameLine
      || frame.left < 0 || frame.top < 0 || frame.right > view.innerWidth || frame.bottom > view.innerHeight
      || overflow(chip) || overflow(label) || overflow(arrow),
  };
}

async function collectScenarioMetrics(page, shot) {
  const selectors = scenarioSelectors();
  if (shot.scenario === 'mw-home-recap') {
    return evaluateDeep(page, ({stageSels, recapSels}) => {
      const pick = (list) => {
        for (const selector of list) {
          const element = querySelectorDeep(document, selector);
          if (element) return element;
        }
        return null;
      };
      const stage = pick(stageSels);
      const recap = pick(recapSels);
      const stageRect = stage ? stage.getBoundingClientRect() : null;
      const recapRect = recap ? recap.getBoundingClientRect() : null;
      const overlap = stageRect && recapRect
        ? Math.max(0, Math.min(stageRect.bottom, recapRect.bottom) - Math.max(stageRect.top, recapRect.top))
        : null;
      return {stageHeight: stageRect ? stageRect.height : null, recapStageOverlapPx: overlap};
    }, {stageSels: selectors.stage, recapSels: selectors.recap});
  }
  if (shot.scenario === 'mw-tempo-chip') {
    return evaluateDeep(page, measureTempoChip);
  }
  if (shot.scenario === 'mw-engine-menu-esc') {
    const metrics = {menuOpenAfterEsc: null, focusReturnedToChip: null, drawerOrBoardTriggered: null};
    const opened = await evaluateDeep(page, ({chipSels}) => {
      let chip = null;
      for (const selector of chipSels) {
        chip = querySelectorDeep(document, selector);
        if (chip) break;
      }
      if (!chip) return false;
      chip.click();
      return true;
    }, {chipSels: selectors.engineChip});
    if (!opened) return metrics;
    await page.waitForTimeout(80);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(80);
    Object.assign(metrics, await evaluateDeep(page, ({chipSels, menuSels, drawerSels, boardSels}) => {
      const pick = (list) => {
        for (const selector of list) {
          const element = querySelectorDeep(document, selector);
          if (element) return element;
        }
        return null;
      };
      const visible = (element) => {
        if (!element) return false;
        const rect = element.getBoundingClientRect();
        const style = getComputedStyle(element);
        return rect.width > 0 && rect.height > 0 && style.display !== 'none' && style.visibility !== 'hidden';
      };
      const chip = pick(chipSels);
      const active = activeElementDeep(document);
      const chipHostsActive = !!active && (active === chip
        || !!chip?.contains?.(active)
        || !!chip?.shadowRoot?.contains?.(active));
      return {
        menuOpenAfterEsc: visible(pick(menuSels)),
        focusReturnedToChip: chipHostsActive,
        drawerOrBoardTriggered: visible(pick(drawerSels)) || visible(pick(boardSels)),
      };
    }, {
      chipSels: selectors.engineChip, menuSels: selectors.engineMenu,
      drawerSels: selectors.drawer, boardSels: selectors.board,
    }));
    return metrics;
  }
  if (shot.scenario === 'mw-split-board' && shot.width === VIEWPORTS.narrow.width) {
    return evaluateDeep(page, ({toggleSels}) => {
      let toggle = null;
      for (const selector of toggleSels) {
        toggle = querySelectorDeep(document, selector);
        if (toggle) break;
      }
      if (!toggle) return {navToggleHit: null};
      const rect = toggle.getBoundingClientRect();
      const hit = elementFromPointDeep(document, rect.left + rect.width / 2, rect.top + rect.height / 2);
      return {navToggleHit: !!(hit && (hit === toggle || toggle.contains(hit)))};
    }, {toggleSels: selectors.navToggle});
  }
  return {};
}

async function captureShot(browser, shot, baseUrl, outDir, repeat) {
  const url = buildScenarioUrl(baseUrl, {scenario: shot.scenario, theme: shot.theme});
  const hashes = [];
  let record = null;
  let metrics = null;
  let firstTempoMetrics = null;
  let failures = [];
  for (let run = 0; run < repeat; run += 1) {
    const context = await browser.newContext({
      viewport: {width: shot.width, height: shot.height},
      deviceScaleFactor: 1,
      reducedMotion: 'no-preference',
    });
    const page = await context.newPage();
    const pageErrors = [];
    const failedRequests = [];
    page.on('pageerror', (error) => pageErrors.push(String(error?.message ?? error)));
    page.on('requestfailed', (request) => failedRequests.push(`${request.url()} ${request.failure()?.errorText ?? ''}`.trim()));
    try {
      await page.addInitScript(freezeClockScript(FROZEN_TIME_MS, {lockPerfClock: true}));
      await page.goto(url, {waitUntil: 'load', timeout: 45000});
      await page.waitForLoadState('networkidle', {timeout: 15000}).catch(() => {});
      await page.evaluate(() => (document.fonts?.ready ?? Promise.resolve())).catch(() => {});
      // Lit 组件异步渲染：页面若暴露 Pinkie.metreWeb.ready 则等它就绪；没有 hook 的静态页立即放行。
      await page.waitForFunction(
        () => !globalThis.Pinkie?.metreWeb || globalThis.Pinkie.metreWeb.ready === true,
        null,
        {timeout: 5000},
      ).catch(() => {});
      await page.waitForTimeout(150);
      const generic = await collectGenericMetrics(page);
      const brandLeaks = scanBrandLeaks(generic.visibleText);
      const specific = await collectScenarioMetrics(page, shot);
      metrics = {
        pageErrors: pageErrors.length,
        failedRequests: failedRequests.length,
        brandLeaks: brandLeaks.length,
        minContrastRatio: generic.minContrastRatio,
        ...specific,
      };
      if (run === 0) {
        failures = [
          ...pageErrors.map((message) => `pageErrors: ${message}`),
          ...failedRequests.map((message) => `failedRequests: ${message}`),
          ...brandLeaks.map((leak) => `brandLeaks: ${leak.name}`),
        ];
      }
      // Saved PNG is the first iteration; keep its tempo geometry in the report.
      // The original full evaluation still applies to the final iteration only.
      if (repeat > 1 && shot.scenario === 'mw-tempo-chip') {
        if (run === 0) {
          const {arrowLeft, textRight, clipped} = specific;
          firstTempoMetrics = {arrowLeft, textRight, clipped};
        }
        if (run < repeat - 1) {
          failTempoGeometry(specific, (key, message) => failures.push(
            `repeat ${run + 1}: ${shot.scenario}[${shot.theme} ${shot.width}px] ${key}: ${message}`,
          ));
        }
      }
      const pngBuffer = await page.screenshot({animations: 'disabled', caret: 'hide'});
      hashes.push(crypto.createHash('sha256').update(pngBuffer).digest('hex'));
      if (run === 0) {
        fs.writeFileSync(path.join(outDir, shot.file), pngBuffer);
        record = formatShotRecord({
          name: shot.name, file: shot.file, os: process.platform, browser: shot.browserName,
          width: shot.width, height: shot.height, pngBuffer,
        });
      }
    } finally {
      await context.close().catch(() => {});
    }
  }
  const determinism = evaluateRepeatDeterminism(hashes);
  const evaluation = evaluateDomMetrics(shot.scenario, metrics, {width: shot.width, theme: shot.theme});
  if (!determinism.ok) failures.push(`determinism: repeat=${repeat} 出现 ${determinism.jitterCount} 张漂移`);
  return {
    record,
    entry: {
      ...shot,
      url,
      checks: shot.checks,
      metrics: firstTempoMetrics ? {...metrics, ...firstTempoMetrics} : metrics,
      ok: evaluation.ok && failures.length === 0 && determinism.ok,
      failures: [...failures, ...evaluation.failures],
    },
    determinism: {name: shot.name, jitterCount: determinism.jitterCount, sha256s: hashes},
  };
}

function reportBase({options, baseUrl, plan, outDir}) {
  return {
    schema: REPORT_SCHEMA,
    platform: options.platform ?? process.platform,
    browser: options.browser,
    baseUrl,
    out: outDir,
    repeat: options.repeat ?? 1,
    plannedShots: plan.length,
    scenarios: [...new Set(plan.map((shot) => shot.scenario))],
    themes: [...new Set(plan.map((shot) => shot.theme))],
  };
}

function writeJson(file, value) {
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
}

// 主入口：dry-run 只写报告；真实拍摄串行单浏览器，逐场景采集指标并写 PNG / shots.jsonl / report.json。
export async function runSuite(options = {}) {
  const platform = options.platform ?? process.platform;
  const browserName = options.browser ?? (platform === 'darwin' ? 'webkit' : 'chromium');
  if (!BROWSERS.includes(browserName)) throw new Error(`--browser 只支持 ${BROWSERS.join(' / ')}，收到：${browserName}`);
  if (!options.out) throw new Error('runSuite 需要 out 目录');
  const outDir = path.resolve(options.out);
  const repeat = options.repeat == null ? 1 : parseRepeat(options.repeat);
  const scenarios = resolveScenarios(options.scenarios);
  const themes = resolveThemes(options.themes);
  const plan = buildShotPlan({scenarios, themes});
  let baseUrl = null;
  let server = null;
  if (options.baseUrl) {
    baseUrl = assertSafeBaseUrl(options.baseUrl).href;
  }
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pinkie-metre-web-suite-'));
  try {
    if (!baseUrl) {
      if (options.dryRun && !options.dist) {
        baseUrl = 'http://127.0.0.1:4173/';
      } else {
        const dist = path.resolve(options.dist ?? path.join('apps', 'metre-web', 'dist'));
        server = await startIsolatedStaticServer(dist);
        baseUrl = server.origin;
      }
    }
    fs.mkdirSync(outDir, {recursive: true});
    const shotsFile = path.join(outDir, 'shots.jsonl');
    const reportFile = path.join(outDir, 'report.json');
    if (options.dryRun) {
      const shots = plan.map((shot) => ({
        name: shot.name,
        file: shot.file,
        scenario: shot.scenario,
        theme: shot.theme,
        viewportKey: shot.viewportKey,
        width: shot.width,
        height: shot.height,
        url: buildScenarioUrl(baseUrl, {scenario: shot.scenario, theme: shot.theme}),
        checks: shot.checks,
      }));
      const report = {
        ...reportBase({options: {...options, browser: browserName, platform}, baseUrl, plan, outDir}),
        dryRun: true,
        shots,
        ok: true,
        failures: [],
      };
      writeJson(reportFile, report);
      fs.writeFileSync(shotsFile, '');
      return report;
    }
    const [{installRealCaptureFontFreeze}, {playwright}] = await Promise.all([
      import('../../tests/visual/lib/real-capture-freeze.mjs'),
      import('../study-desk/harness.mjs'),
    ]);
    const browser = await playwright()[browserName].launch({headless: true});
    installRealCaptureFontFreeze(browser);
    const entries = [];
    const records = [];
    const determinism = [];
    try {
      for (const shot of plan) {
        const captured = await captureShot(browser, {...shot, browserName}, baseUrl, outDir, repeat);
        entries.push(captured.entry);
        records.push(captured.record);
        determinism.push(captured.determinism);
      }
    } finally {
      await browser.close().catch(() => {});
    }
    fs.writeFileSync(shotsFile, records.map((record) => `${JSON.stringify(record)}\n`).join(''));
    const failures = entries.flatMap((entry) => entry.failures.map((failure) => `${entry.name}: ${failure}`));
    const report = {
      ...reportBase({options: {...options, browser: browserName, platform}, baseUrl, plan, outDir}),
      dryRun: false,
      capturedShots: records.length,
      shots: entries,
      determinism,
      ok: failures.length === 0,
      failures,
    };
    writeJson(reportFile, report);
    return report;
  } finally {
    fs.rmSync(stateDir, {recursive: true, force: true});
    if (server) await server.close();
  }
}

export const USAGE = `用法：node tools/pr-shots/metre-web-suite.mjs --out <dir> [选项]
  --out <dir>              截图与报告输出目录（必填）
  --browser webkit|chromium  默认 macOS=webkit，其他平台=chromium
  --base-url <url>         只连 http/https；拒绝正式网关 18789
  --dist <dir>             无 --base-url 时用它启动 127.0.0.1 随机端口静态预览
  --dry-run                不启动浏览器，只写 report.json 与空 shots.jsonl
  --scenarios <id1,id2>    只拍指定场景
  --repeat <n>             每张重复抓拍次数，校验 0 抖动（1–20）`;

function isDirectRun() {
  const entry = process.argv[1];
  if (!entry) return false;
  const self = fileURLToPath(import.meta.url);
  try {
    return fs.realpathSync(path.resolve(entry)) === fs.realpathSync(self);
  } catch {
    return path.resolve(entry) === self;
  }
}

async function main(argv = process.argv.slice(2)) {
  const options = parseCliArgs(argv);
  if (options.help) {
    console.log(USAGE);
    return 0;
  }
  const report = await runSuite(options);
  console.log(`metre-web-suite: ${report.dryRun ? 'dry-run' : 'captured'} ${report.plannedShots} 张 → ${report.out}`);
  if (!report.ok) {
    for (const failure of report.failures) console.error(`✗ ${failure}`);
    return 1;
  }
  return 0;
}

if (isDirectRun()) {
  main().then((code) => {
    if (code) process.exitCode = code;
  }).catch((error) => {
    console.error(`metre-web-suite: ${error?.message ?? error}`);
    process.exitCode = 1;
  });
}
