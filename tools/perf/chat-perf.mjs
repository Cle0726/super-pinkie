#!/usr/bin/env node
// 长对话 / 长时间开着的性能量测：真装好的控制页（含全部注入脚本）+ 假网关。
//   node tools/perf/chat-perf.mjs --control-ui <dir> [--label before] [--channel msedge] [--soak 180]
// 只量 CPU / 版面 / 定时器 / 观察器 / 节点数；跑机没有显卡，GPU 占用量不了。
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {REPO_ROOT, startRealUiServer} from '../../tests/visual/lib/real-harness.mjs';

const require = createRequire(import.meta.url);
const {chromium} = require('playwright');

const arg = (name, fallback) => {
  const at = process.argv.indexOf('--' + name);
  return at >= 0 && process.argv[at + 1] ? process.argv[at + 1] : fallback;
};
const controlUiDir = path.resolve(arg('control-ui', ''));
const label = arg('label', 'before');
const channel = arg('channel', '');
const soakSeconds = Number(arg('soak', '120'));
const outDir = path.resolve(arg('out', 'perf-out'));
fs.mkdirSync(outDir, {recursive: true});

const SESSION = 'agent:main:dashboard:perf0001';

function history(turns) {
  const out = [];
  const base = Date.now() - turns * 60_000;
  for (let i = 1; i <= turns; i += 1) {
    const at = base + i * 60_000;
    out.push({role: 'user', content: [{type: 'text', text: `第 ${i} 轮：帮我看看这个模块还有什么问题，顺手整理一下。`}], timestamp: at});
    out.push({role: 'assistant', content: [
      {type: 'thinking', thinking: `先看第 ${i} 个模块的入口，再跑一遍检查。`},
      {type: 'text', text: '我先读一下代码。'},
      {type: 'toolCall', id: `h_read_${i}`, name: 'read', arguments: {path: `src/module-${i}.mjs`}},
    ], stopReason: 'toolUse', timestamp: at + 1000});
    out.push({role: 'toolResult', toolCallId: `h_read_${i}`, toolName: 'read', content: [{type: 'text', text: Array.from({length: 40}, (_, n) => `export const value${n} = compute(${n}, "module-${i}");`).join('\n')}], timestamp: at + 2000});
    out.push({role: 'assistant', content: [{type: 'toolCall', id: `h_exec_${i}`, name: 'exec', arguments: {command: `node --test tests/module-${i}.test.mjs`}}], stopReason: 'toolUse', timestamp: at + 3000});
    out.push({role: 'toolResult', toolCallId: `h_exec_${i}`, toolName: 'exec', content: [{type: 'text', text: `# pass ${20 + i}\n# fail 0\n`.repeat(10)}], timestamp: at + 4000});
    out.push({role: 'assistant', content: [{type: 'text', text: `第 ${i} 轮看完了。\n\n## 结论\n\n- 入口没有问题\n- 有两处重复计算\n- 测试全部通过\n\n\`\`\`js\nfunction total(list) {\n  return list.reduce((sum, item) => sum + item.value, 0);\n}\n\`\`\`\n\n| 文件 | 行数 | 状态 |\n| --- | --- | --- |\n| module-${i}.mjs | 120 | 已整理 |\n| module-${i}.test.mjs | 40 | 通过 |\n\n下一步可以把重复计算挪到一个地方。`}], stopReason: 'stop', timestamp: at + 5000});
  }
  return out;
}

// 装在页面脚本之前：按来源脚本记观察器、定时器、rAF 花掉的时间，和还活着的定时器 / 观察器个数。
function instrument() {
  const stats = new Map();
  const live = {intervals: new Map(), mo: new Map(), ro: new Set(), io: new Set()};
  const who = () => {
    const lines = String(new Error().stack).split('\n').slice(2);
    for (const line of lines) {
      const hit = /\/([A-Za-z0-9._-]*)(?:\?[^:]*)?:(\d+):\d+/.exec(line);
      if (hit && !/^(laolao-dom-watch|laolao-quiet)/.test(hit[1])) return `${hit[1] || 'page'}:${hit[2]}`;
    }
    return 'other';
  };
  const add = (src, kind, ms) => {
    const key = `${kind}|${src}`;
    const row = stats.get(key) || {n: 0, ms: 0, max: 0};
    row.n += 1; row.ms += ms; row.max = Math.max(row.max, ms);
    stats.set(key, row);
  };
  const timed = (src, kind, fn) => typeof fn !== 'function' ? fn : function (...args) {
    const start = performance.now();
    try { return fn.apply(this, args); } finally { add(src, kind, performance.now() - start); }
  };
  const nSetInterval = window.setInterval.bind(window), nClearInterval = window.clearInterval.bind(window);
  window.setInterval = (fn, ms, ...rest) => {
    const src = who();
    const id = nSetInterval(timed(src, 'interval', fn), ms, ...rest);
    live.intervals.set(id, `${src}@${ms}ms`);
    return id;
  };
  window.clearInterval = (id) => { live.intervals.delete(id); return nClearInterval(id); };
  const nSetTimeout = window.setTimeout.bind(window);
  window.setTimeout = (fn, ms, ...rest) => nSetTimeout(timed(who(), 'timeout', fn), ms, ...rest);
  const nRaf = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = (fn) => nRaf(timed(who(), 'raf', fn));
  const NativeMO = window.MutationObserver;
  window.MutationObserver = class extends NativeMO {
    constructor(callback) {
      const src = who();
      super(timed(src, 'mo', callback));
      this.__src = src;
    }
    observe(target, options) { live.mo.set(this, `${this.__src}${options?.subtree ? ' subtree' : ''}${options?.characterData ? ' text' : ''}`); return super.observe(target, options); }
    disconnect() { live.mo.delete(this); return super.disconnect(); }
  };
  for (const [name, set, kind] of [['ResizeObserver', live.ro, 'ro'], ['IntersectionObserver', live.io, 'io']]) {
    const Native = window[name];
    if (!Native) continue;
    window[name] = class extends Native {
      constructor(callback, options) { const src = who(); super(timed(src, kind, callback), options); this.__src = src; }
      observe(...a) { set.add(this); return super.observe(...a); }
      disconnect() { set.delete(this); return super.disconnect(); }
    };
  }
  let longTasks = {n: 0, ms: 0, max: 0};
  let frames = [], draws = 0;
  const tickFrame = (t) => { frames.push(t); nRaf(tickFrame); };
  nRaf(tickFrame);
  for (const proto of [window.WebGLRenderingContext?.prototype, window.WebGL2RenderingContext?.prototype]) {
    if (!proto) continue;
    const native = proto.drawElements;
    proto.drawElements = function (...args) { draws += 1; return native.apply(this, args); };
  }
  window.__chat = {
    reset() { frames = []; draws = 0; },
    take() {
      const gaps = frames.slice(1).map((t, i) => t - frames[i]).sort((a, b) => a - b);
      const at = (q) => gaps.length ? Math.round(gaps[Math.min(gaps.length - 1, Math.floor(gaps.length * q))]) : 0;
      return {frames: frames.length, gapP50: at(.5), gapP95: at(.95), gapMax: at(1), over50ms: gaps.filter((g) => g > 50).length, draws, drawsPerFrame: Math.round(draws / Math.max(1, frames.length) * 10) / 10};
    },
  };
  try {
    new PerformanceObserver((list) => { for (const e of list.getEntries()) { longTasks.n += 1; longTasks.ms += e.duration; longTasks.max = Math.max(longTasks.max, e.duration); } }).observe({type: 'longtask', buffered: true});
  } catch {}
  window.__perf = {
    reset() { stats.clear(); longTasks = {n: 0, ms: 0, max: 0}; },
    take() {
      const rows = [...stats].map(([key, v]) => ({key, n: v.n, ms: Math.round(v.ms * 10) / 10, max: Math.round(v.max * 10) / 10}));
      rows.sort((a, b) => b.ms - a.ms);
      const count = (values) => { const m = {}; for (const v of values) m[v] = (m[v] || 0) + 1; return m; };
      return {
        rows: rows.slice(0, 25),
        longTasks: {n: longTasks.n, ms: Math.round(longTasks.ms), max: Math.round(longTasks.max)},
        intervals: count(live.intervals.values()),
        mutationObservers: count(live.mo.values()),
        resizeObservers: live.ro.size,
        intersectionObservers: live.io.size,
      };
    },
  };
}

const METRICS = ['TaskDuration', 'ScriptDuration', 'LayoutDuration', 'RecalcStyleDuration', 'LayoutCount', 'RecalcStyleCount', 'Nodes', 'JSHeapUsedSize', 'JSEventListeners'];
async function metrics(cdp) {
  const {metrics: list} = await cdp.send('Performance.getMetrics');
  return Object.fromEntries(list.filter((m) => METRICS.includes(m.name)).map((m) => [m.name, m.value]));
}

const sources = new Map();
function snippet(file, line, column) {
  if (!/\.(js|mjs)$/.test(file)) return '';
  if (!sources.has(file)) {
    const full = [path.join(controlUiDir, file), path.join(controlUiDir, 'assets', file)].find((f) => fs.existsSync(f));
    sources.set(file, full ? fs.readFileSync(full, 'utf8').split('\n') : null);
  }
  const text = sources.get(file)?.[line];
  return text ? text.slice(Math.max(0, column - 90), column + 150) : '';
}

function summarizeProfile(profile) {
  const self = new Map();
  const byId = new Map(profile.nodes.map((n) => [n.id, n]));
  const deltas = profile.timeDeltas || [];
  for (let i = 0; i < (profile.samples || []).length; i += 1) {
    const node = byId.get(profile.samples[i]);
    if (!node) continue;
    const {url, functionName, lineNumber} = node.callFrame;
    if (functionName === '(idle)' || functionName === '(program)') continue;
    const file = url ? url.split('?')[0].split('/').pop() : functionName;
    const key = url ? `${file}:${lineNumber + 1} ${functionName || '(anon)'}` : file;
    self.set(key, (self.get(key) || 0) + (deltas[i] || 0));
  }
  const parent = new Map();
  for (const n of profile.nodes) for (const c of n.children || []) parent.set(c, n.id);
  const callers = new Map();
  const where = new Map();
  for (let i = 0; i < (profile.samples || []).length; i += 1) {
    const node = byId.get(profile.samples[i]);
    if (!node || !/^(get scrollHeight|getBoundingClientRect|querySelectorAll|querySelector|getPointAtLength|closest|checkVisibility|get offsetParent|get offsetHeight|get clientHeight)$/.test(node.callFrame.functionName)) continue;
    let up = byId.get(parent.get(node.id));
    while (up && !up.callFrame.url) up = byId.get(parent.get(up.id));
    const at = up ? `${up.callFrame.url.split('?')[0].split('/').pop()}:${up.callFrame.lineNumber + 1}:${up.callFrame.columnNumber + 1} ${up.callFrame.functionName || '(anon)'}` : '?';
    const key = `${node.callFrame.functionName} <- ${at}`;
    callers.set(key, (callers.get(key) || 0) + (deltas[i] || 0));
    if (up) where.set(key, snippet(up.callFrame.url.split('?')[0].split('/').pop(), up.callFrame.lineNumber, up.callFrame.columnNumber));
  }
  const files = new Map();
  for (const [key, us] of self) {
    const file = key.split(/[: ]/)[0];
    files.set(file, (files.get(file) || 0) + us);
  }
  const top = (map, n) => [...map].sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, us]) => `${(us / 1000).toFixed(0)}ms ${k}`);
  return {files: top(files, 14), functions: top(self, 25), callers: [...callers].sort((a, b) => b[1] - a[1]).slice(0, 14).map(([k, us]) => ({ms: Math.round(us / 1000), at: k, code: where.get(k) || ''})),
    hot: [...self].filter(([k]) => /\.m?js:\d+ /.test(k)).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, us]) => { const n = profile.nodes.find((node) => { const c = node.callFrame; return c.url && `${c.url.split('?')[0].split('/').pop()}:${c.lineNumber + 1} ${c.functionName || '(anon)'}` === k; }); return {ms: Math.round(us / 1000), at: k, code: n ? snippet(k.split(':')[0], n.callFrame.lineNumber, n.callFrame.columnNumber) : ''}; })};
}

async function measure(page, cdp, name, seconds, during) {
  await page.evaluate(() => { window.__perf.reset(); window.__chat.reset(); });
  const logAt = await page.evaluate(() => window.__fake.log.length);
  const before = await metrics(cdp);
  await cdp.send('Profiler.start');
  const started = Date.now();
  if (during) await during();
  const rest = seconds * 1000 - (Date.now() - started);
  if (rest > 0) await page.waitForTimeout(rest);
  const {profile} = await cdp.send('Profiler.stop');
  const after = await metrics(cdp);
  const wall = (Date.now() - started) / 1000;
  const page_ = await page.evaluate((from) => ({
    requests: window.__fake.log.slice(from).filter((e) => JSON.stringify(e).includes('method')).reduce((m, e) => { const hit = /"method":"([^"]+)"/.exec(JSON.stringify(e)); if (hit) m[hit[1]] = (m[hit[1]] || 0) + 1; return m; }, {}),
    perf: window.__perf.take(),
    chat: window.__chat.take(),
    groups: document.querySelectorAll('.chat-thread .chat-group').length,
    parked: document.querySelectorAll('.chat-group[data-pinkie-offscreen]').length,
    elements: document.getElementsByTagName('*').length,
    animations: (() => { const m = {}; for (const a of document.getAnimations()) { if (a.playState !== 'running') continue; const k = `${a.animationName || a.transitionProperty || 'waapi'}${a.effect?.getTiming?.().iterations === Infinity ? ' (infinite)' : ''}`; m[k] = (m[k] || 0) + 1; } return m; })(),
  }), logAt);
  const d = (k) => Math.round((after[k] - before[k]) * 1000);
  const result = {
    label, name, wallSeconds: Math.round(wall),
    cpuMs: {task: d('TaskDuration'), script: d('ScriptDuration'), layout: d('LayoutDuration'), style: d('RecalcStyleDuration')},
    counts: {layouts: after.LayoutCount - before.LayoutCount, styleRecalcs: after.RecalcStyleCount - before.RecalcStyleCount},
    size: {nodes: after.Nodes, elements: page_.elements, heapMB: Math.round(after.JSHeapUsedSize / 1e5) / 10, listeners: after.JSEventListeners, groups: page_.groups, parked: page_.parked},
    animations: page_.animations,
    requests: page_.requests,
    chat: page_.chat,
    ...page_.perf,
    profile: summarizeProfile(profile),
  };
  console.log('PERF ' + JSON.stringify(result));
  fs.appendFileSync(path.join(outDir, `${label}.jsonl`), JSON.stringify(result) + '\n');
  return result;
}

const VARIANTS = {
  base: {},
  noambient: {ambient: false},
  norig: {webgl: false},
  noblur: {css: '*,*::before,*::after{backdrop-filter:none!important;-webkit-backdrop-filter:none!important}'},
  noanim: {css: '*,*::before,*::after{animation:none!important;transition:none!important}'},
  nofilter: {css: '*,*::before,*::after{filter:none!important;box-shadow:none!important}'},
  alloff: {ambient: false, webgl: false, css: '*,*::before,*::after{backdrop-filter:none!important;-webkit-backdrop-filter:none!important;animation:none!important;transition:none!important;filter:none!important;box-shadow:none!important}'},
};

async function openChat(browser, origin, turns, variant = {}) {
  const context = await browser.newContext({viewport: {width: 1280, height: 800}, deviceScaleFactor: 1.25, locale: 'zh-CN', serviceWorkers: 'block'});
  await context.addInitScript(instrument);
  await context.addInitScript((v) => {
    if (v.ambient === false) window.__perfNoAmbient = true;
    if (v.webgl === false) {
      const native = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (kind, ...rest) { return /webgl/.test(kind) ? null : native.call(this, kind, ...rest); };
    }
    if (v.css) {
      const add = () => { const style = document.createElement('style'); style.textContent = v.css; document.documentElement.append(style); };
      if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', add, {once: true}); else add();
    }
  }, variant);
  await context.addInitScript(({session, seed}) => {
    localStorage.clear(); sessionStorage.clear();
    sessionStorage.setItem('laolao:startup-home-seen', '1');
    localStorage.setItem('laolao:active-mode', 'chat');
    localStorage.setItem('laolao.workspaceMode.v1', 'chat');
    localStorage.setItem('laolao:last-session:chat', session);
    localStorage.setItem('openclaw.i18n.locale', 'zh-CN');
    const gatewayUrl = location.origin.replace(/^http/, 'ws');
    const settings = JSON.stringify({gatewayUrl, token: 'perf', sessionKey: session, lastActiveSessionKey: session, themeMode: 'light', chatShowThinking: true, navCollapsed: false, navWidth: 238});
    localStorage.setItem('openclaw.control.settings.v1', settings);
    localStorage.setItem(`openclaw.control.settings.v1:${gatewayUrl}`, settings);
    localStorage.setItem(`openclaw.control.currentGateway.v1:${gatewayUrl}`, gatewayUrl);
    if (window.__perfNoAmbient) localStorage.setItem('pinkie-buddy-prefs-v1', JSON.stringify({ambient: false}));
    window.__fakeSeedHistory = seed;
  }, {session: SESSION, seed: history(turns)});
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`${origin}/chat?harnessSession=active&session=${encodeURIComponent(SESSION)}`, {waitUntil: 'load', timeout: 90_000});
  await page.waitForFunction(() => !document.getElementById('laolao-splash'), {timeout: 60_000});
  await page.waitForFunction(() => document.querySelectorAll('.chat-thread .chat-group').length >= 2, {timeout: 60_000});
  await page.waitForTimeout(6000);
  const cdp = await context.newCDPSession(page);
  await cdp.send('Performance.enable');
  await cdp.send('Profiler.enable');
  await cdp.send('Profiler.setSamplingInterval', {interval: 500});
  return {context, page, cdp, errors};
}

// 哪些 CSS 选择器最费样式计算（DevTools 的 Selector stats 同源数据）。
async function selectorStats(cdp, during) {
  const events = [];
  const onData = ({value}) => events.push(...value);
  cdp.on('Tracing.dataCollected', onData);
  await cdp.send('Tracing.start', {transferMode: 'ReportEvents', traceConfig: {includedCategories: ['disabled-by-default-blink.debug', 'disabled-by-default-devtools.timeline']}});
  await during();
  const done = new Promise((resolve) => cdp.once('Tracing.tracingComplete', resolve));
  await cdp.send('Tracing.end');
  await done;
  cdp.off('Tracing.dataCollected', onData);
  const rows = new Map();
  let recalcs = 0, recalcUs = 0, elements = 0, layerPaints = 0, paintUs = 0;
  for (const event of events) {
    const timings = event.args?.selector_stats?.selector_timings;
    if (timings) for (const t of timings) {
      const row = rows.get(t.selector) || {us: 0, tried: 0, matched: 0};
      row.us += t['elapsed (us)'] || 0; row.tried += t.match_attempts || 0; row.matched += t.match_count || 0;
      rows.set(t.selector, row);
    }
    if (event.name === 'UpdateLayoutTree' && event.dur) { recalcs += 1; recalcUs += event.dur; elements += event.args?.elementCount || 0; }
    if (event.name === 'Paint' && event.dur) { layerPaints += 1; paintUs += event.dur; }
  }
  const top = [...rows].sort((a, b) => b[1].us - a[1].us).slice(0, 40).map(([selector, r]) => `${(r.us / 1000).toFixed(0)}ms tried=${r.tried} hit=${r.matched} ${selector.slice(0, 160)}`);
  return {recalcs, recalcMs: Math.round(recalcUs / 1000), elementsStyled: elements, paints: layerPaints, paintMs: Math.round(paintUs / 1000), selectors: top};
}

// 一段长回复，按网关的节奏（约每 150ms 一段）一点点吐出来。
function streamReply(page, pieces, everyMs) {
  return page.evaluate(async ({pieces: count, everyMs: gap}) => {
    const fake = window.__fake;
    const runId = 'perf-stream-' + Date.now();
    const emit = (event, payload) => { for (const socket of fake.state.sockets) socket._event(event, {sessionKey: fake.SK, agentId: 'main', runId, seq: 0, ...payload}); };
    fake.state.activeRuns.add(runId);
    emit('agent', {stream: 'lifecycle', ts: Date.now(), data: {phase: 'start'}});
    let full = '';
    for (let i = 0; i < count; i += 1) {
      const delta = i % 12 === 0 ? `\n\n## 第 ${i / 12 + 1} 部分\n\n` : `这是第 ${i} 段说明，里面有 \`code_${i}\` 和一些**重点**内容。`;
      full += delta;
      const message = {role: 'assistant', content: [{type: 'text', text: full}], timestamp: Date.now()};
      emit('chat', {state: 'delta', deltaText: delta, message});
      emit('agent', {stream: 'assistant', ts: Date.now(), data: {text: full, delta}});
      await new Promise((resolve) => setTimeout(resolve, gap));
    }
    fake.state.activeRuns.delete(runId);
    emit('agent', {stream: 'lifecycle', ts: Date.now(), data: {phase: 'end'}});
    emit('chat', {state: 'final', stopReason: 'stop', message: {role: 'assistant', content: [{type: 'text', text: full}], timestamp: Date.now()}});
  }, {pieces, everyMs});
}

const mode = arg('mode', 'full');
const server = await startRealUiServer({controlUiDir, repoRoot: REPO_ROOT, ports: [0]});
const browser = await chromium.launch({headless: true, ...(channel ? {channel} : {}), args: ['--enable-precise-memory-info']});
try {
  if (mode === 'why') {
    // 回复出字时，样式为什么要重算、算了多少元素、页面根上的属性改了几次。
    const {context, page, cdp} = await openChat(browser, server.origin, 40);
    await page.evaluate(() => {
      window.__attrs = {};
      new MutationObserver((list) => { for (const m of list) { const k = `${m.target.tagName} ${m.attributeName}${m.target.getAttribute(m.attributeName) === m.oldValue ? ' (same)' : ''}`; window.__attrs[k] = (window.__attrs[k] || 0) + 1; } })
        .observe(document.documentElement, {attributes: true, attributeOldValue: true});
      new MutationObserver((list) => { for (const m of list) { const k = `${m.target.tagName} ${m.attributeName}${m.target.getAttribute(m.attributeName) === m.oldValue ? ' (same)' : ''}`; window.__attrs[k] = (window.__attrs[k] || 0) + 1; } })
        .observe(document.body, {attributes: true, attributeOldValue: true});
    });
    for (const round of ['first', 'second']) {
      const events = [];
      const onData = ({value}) => events.push(...value);
      cdp.on('Tracing.dataCollected', onData);
      await page.evaluate(() => { window.__attrs = {}; });
      await cdp.send('Tracing.start', {transferMode: 'ReportEvents', traceConfig: {includedCategories: ['disabled-by-default-devtools.timeline', 'disabled-by-default-devtools.timeline.invalidationTracking', 'devtools.timeline']}});
      await streamReply(page, 12, 150);
      const done = new Promise((resolve) => cdp.once('Tracing.tracingComplete', resolve));
      await cdp.send('Tracing.end');
      await done;
      cdp.off('Tracing.dataCollected', onData);
      const count = new Map();
      const bump = (key, by = 1) => count.set(key, (count.get(key) || 0) + by);
      const recalcs = [];
      for (const e of events) {
        if (e.name === 'UpdateLayoutTree' && e.args?.elementCount !== undefined) recalcs.push([e.args.elementCount, Math.round((e.dur || 0) / 1000)]);
        const d = e.args?.data;
        if (!d) continue;
        if (e.name === 'ScheduleStyleInvalidationTracking') bump(`schedule ${d.changedAttribute ? 'attr ' + d.changedAttribute : d.changedClass ? 'class ' + d.changedClass : d.changedPseudo ? 'pseudo ' + d.changedPseudo : d.changedId ? 'id ' + d.changedId : d.invalidatedSelectorId || '?'} on ${String(d.nodeName).slice(0, 60)}`);
        if (e.name === 'StyleRecalcInvalidationTracking') bump(`recalc ${d.reason}${d.extraData ? ' ' + d.extraData : ''} on ${String(d.nodeName).slice(0, 60)}`);
        if (e.name === 'StyleInvalidatorInvalidationTracking') bump(`invalidator ${d.reason} on ${String(d.nodeName).slice(0, 60)}`);
      }
      recalcs.sort((a, b) => b[1] - a[1]);
      console.log('WHY ' + JSON.stringify({label, round, recalcs: recalcs.length, elements: recalcs.reduce((n, r) => n + r[0], 0), ms: recalcs.reduce((n, r) => n + r[1], 0), biggest: recalcs.slice(0, 8)}));
      for (const [key, n] of [...count].sort((a, b) => b[1] - a[1]).slice(0, 45)) console.log(`WHY-ROW ${round} ${n} ${key}`);
      console.log('WHY-ATTRS ' + round + ' ' + JSON.stringify(await page.evaluate(() => window.__attrs)));
      await page.waitForTimeout(3000);
    }
    await context.close();
  } else if (mode === 'chat') {
    // 平时聊天：闲着、打字、回复出字两次、回复完、滚动。看掉帧，也看小碧琪的动画循环有没有越叠越多。
    for (const turns of [2, 40]) {
      const {context, page, cdp, errors} = await openChat(browser, server.origin, turns);
      const box = page.locator('.agent-chat__composer-combobox textarea').first();
      const line = async (name, seconds, during) => {
        const r = await measure(page, cdp, `${name}-${turns}turns`, seconds, during);
        const rig = r.rows.filter((row) => row.key.startsWith('raf|laolao-buddy-rig')).reduce((n, row) => n + row.n, 0);
        console.log('CHAT ' + JSON.stringify({label, name: r.name, wall: r.wallSeconds, task: r.cpuMs.task, script: r.cpuMs.script, style: r.cpuMs.style, layout: r.cpuMs.layout,
          longTasks: r.longTasks, ...r.chat, rigCallbacks: rig, rigPerFrame: Math.round(rig / Math.max(1, r.chat.frames) * 10) / 10, elements: r.size.elements}));
        console.log('TOP ' + JSON.stringify({label, name: r.name, functions: r.profile.functions.slice(0, 12), callers: r.profile.callers.slice(0, 6).map((c) => ({ms: c.ms, at: c.at, code: c.code.slice(0, 160)}))}));
      };
      await line('idle', 6);
      await line('typing', 6, async () => { await box.click(); await box.pressSequentially('帮我把这一段再检查一遍，顺手把重复的地方合起来，然后跑一下测试。'.repeat(2), {delay: 60}); });
      await box.fill('');
      await page.mouse.move(2, 2);
      await line('reply-1', 8, () => streamReply(page, 30, 150));
      await line('after-reply-1', 6);
      await line('reply-2', 8, () => streamReply(page, 30, 150));
      await line('after-reply-2', 6);
      await line('scroll', 6, async () => {
        await page.mouse.move(700, 400);
        for (let i = 0; i < 30; i += 1) { await page.mouse.wheel(0, i < 15 ? -600 : 600); await page.waitForTimeout(120); }
      });
      if (errors.length) console.log('PAGEERRORS ' + JSON.stringify(errors.slice(0, 5)));
      await context.close();
    }
  } else if (mode === 'reuse') {
    // 长会话久开不动：数定时对账每次要了多少条记录、花了多少脚本时间。
    for (const turns of [40, 120]) {
      const {context, page, cdp, errors} = await openChat(browser, server.origin, turns, {webgl: false});
      await page.evaluate(() => {
        window.__historyAsks = [];
        for (const socket of window.__fake.state.sockets) {
          const send = socket.send.bind(socket);
          socket.send = (raw) => {
            const frame = JSON.parse(raw);
            if (frame.method === 'chat.history') window.__historyAsks.push(frame.params?.limit ?? 0);
            return send(raw);
          };
        }
      });
      const result = await measure(page, cdp, `reuse-idle-${turns}turns`, 60);
      const asks = await page.evaluate(() => window.__historyAsks);
      console.log('ASKS ' + JSON.stringify({label, turns, script: result.cpuMs.script, task: result.cpuMs.task,
        byLimit: asks.reduce((m, n) => { m[n] = (m[n] || 0) + 1; return m; }, {})}));
      if (errors.length) console.log('PAGEERRORS ' + JSON.stringify(errors.slice(0, 5)));
      await context.close();
    }
  } else if (mode === 'variants') {
    for (const [name, variant] of Object.entries(VARIANTS)) {
      const {context, page, cdp, errors} = await openChat(browser, server.origin, 40, variant);
      await measure(page, cdp, `${name}-idle`, 10);
      await measure(page, cdp, `${name}-stream`, 5, () => streamReply(page, 24, 150));
      if (errors.length) console.log('PAGEERRORS ' + JSON.stringify(errors.slice(0, 5)));
      await context.close();
    }
    const {context, page, cdp} = await openChat(browser, server.origin, 40);
    console.log('SELECTORS ' + JSON.stringify({label, ...(await selectorStats(cdp, () => streamReply(page, 8, 150)))}));
    await context.close();
  } else {
    for (const turns of [2, 40]) {
      const {context, page, cdp, errors} = await openChat(browser, server.origin, turns);
      await measure(page, cdp, `idle-${turns}turns`, 20);
      await measure(page, cdp, `stream-${turns}turns`, 8, () => streamReply(page, 40, 150));
      await measure(page, cdp, `idle-after-stream-${turns}turns`, 20);
      if (turns === 40) {
        // 聊久了：连着跑很多轮带工具的回合，看定时器 / 观察器 / 节点是不是越积越多。
        await measure(page, cdp, 'tool-runs-x8', 5, async () => {
          for (let i = 0; i < 8; i += 1) await page.evaluate((n) => window.__fake.scenario('multiTool', {gap: 60, tools: 6, userText: `连续任务 ${n}`}), i);
        });
        await measure(page, cdp, 'idle-after-runs', 30);
      }
      if (errors.length) console.log('PAGEERRORS ' + JSON.stringify(errors.slice(0, 5)));
      await context.close();
    }
  }
} finally {
  await browser.close();
  await server.close();
}
