// 卡顿自测在页面里跑的部分：数「干了多少活」，再演一段长聊天。
// 两个函数都会被整段送进浏览器，不能引用这个文件里的其他东西。

// 装在所有页面脚本之前。只数次数，不改任何行为。
export function installProbe() {
  const counts = new Map();      // `${种类}|${来源文件}` -> 次数
  const bySource = new Map();
  const bump = (kind, source, by = 1) => {
    counts.set(kind, (counts.get(kind) || 0) + by);
    if (!source) return;
    const key = `${kind}|${source}`;
    bySource.set(key, (bySource.get(key) || 0) + by);
  };
  // 共享的调度文件只是转手，真正的来源在它后面一层。
  const PASS_THROUGH = /^(?:laolao-dom-watch|laolao-quiet)/;
  const source = () => {
    for (const line of String(new Error().stack).split('\n').slice(2)) {
      const hit = /\/([\w.-]+\.m?js)[^/]*?:(\d+):\d+\)?$/.exec(line);
      if (hit && !PASS_THROUGH.test(hit[1])) return `${hit[1]}:${hit[2]}`;
    }
    return '页面自己';
  };
  const counted = (kind, from, fn) => typeof fn !== 'function' ? fn : function (...args) {
    bump(kind, from);
    return fn.apply(this, args);
  };

  const nativeRaf = window.requestAnimationFrame.bind(window);
  const nativeTimeout = window.setTimeout.bind(window);
  const nativeInterval = window.setInterval.bind(window);
  window.requestAnimationFrame = (fn) => nativeRaf(counted('frames', source(), fn));
  window.setTimeout = (fn, ms, ...rest) => nativeTimeout(counted('timers', source(), fn), ms, ...rest);
  window.setInterval = (fn, ms, ...rest) => nativeInterval(counted('timers', source(), fn), ms, ...rest);

  // 查元素：只数次数；来源隔 500 次抽一次，免得量的动作本身拖慢页面。
  let lookups = 0;
  const countLookups = (proto, names) => {
    for (const name of names) {
      const native = proto[name];
      proto[name] = function (...args) {
        lookups += 1;
        if (lookups % 500 === 0) bump('lookups', source(), 500);
        return native.apply(this, args);
      };
    }
  };
  countLookups(Element.prototype, ['querySelector', 'querySelectorAll', 'closest', 'matches']);
  countLookups(Document.prototype, ['querySelector', 'querySelectorAll']);

  // 新建了多少画面元素：旧内容被拆掉重画，这个数会成倍涨。
  const size = (node) => node.nodeType === 1 ? 1 + node.getElementsByTagName('*').length : 0;
  const place = (node) => {
    const el = node.nodeType === 1 ? node : node.parentElement;
    const host = el?.closest?.('.pinkie-process, .chat-bubble, .chat-group, .agent-chat__composer-shell, .sidebar, .chat-thread');
    return host ? host.className.toString().split(/\s+/).slice(0, 2).join('.') : (el?.tagName || '?').toLowerCase();
  };
  const built = new MutationObserver((records) => take(records));
  const take = (records) => {
    for (const record of records) for (const node of record.addedNodes) {
      const n = size(node);
      if (n) bump('built', place(record.target), n);
    }
  };
  built.observe(document, {childList: true, subtree: true});

  const top = (kind, limit = 4) => [...bySource].filter(([key]) => key.startsWith(`${kind}|`))
    .sort((a, b) => b[1] - a[1]).slice(0, limit).map(([key, n]) => ({from: key.slice(kind.length + 1), n}));
  window.__lagProbe = {
    nativeRaf, nativeTimeout,
    reset() { take(built.takeRecords()); counts.clear(); bySource.clear(); lookups = 0; },
    read() {
      take(built.takeRecords());
      return {
        frames: counts.get('frames') || 0, timers: counts.get('timers') || 0,
        built: counts.get('built') || 0, lookups,
        elements: document.getElementsByTagName('*').length,
        top: {frames: top('frames'), timers: top('timers'), built: top('built'), lookups: top('lookups')},
      };
    },
  };
}

// 演一段聊天。每一步都等页面真的画完再走下一步，所以慢电脑和快电脑干的活一样多。
// 卡到 maxMs 还没演完就停在这一步，返回演了几步：按实际步数平均，照样能判，不会因为太卡反而「没量成」。
export async function playChat({part, reply, pieces, steps, from, minGap, brief, maxMs = 30_000}) {
  const fake = window.__fake, {nativeRaf, nativeTimeout} = window.__lagProbe;
  const painted = () => new Promise((resolve) => nativeRaf(() => nativeRaf(() => nativeTimeout(resolve, 0))));
  const gap = async (ms = minGap) => { const at = performance.now(); await painted(); await new Promise((resolve) => nativeTimeout(resolve, Math.max(0, ms - (performance.now() - at)))); };
  const text = (value) => [{type: 'text', text: value}];
  const until = performance.now() + maxMs;
  let played = 0;
  const runId = window.__lagRun;
  const base = {runId, sessionKey: fake.SK, agentId: 'main', seq: 0};
  const send = (event, payload) => { for (const socket of fake.state.sockets) socket._event(event, {...base, ...payload}); };
  const agent = (stream, data) => send('agent', {stream, ts: Date.now(), data});
  // 网关每次都发这一轮到现在的全文，命令之间说的话也算在里面。
  const say = (added) => {
    const full = window.__lagText = (window.__lagText || '') + added;
    send('chat', {state: 'delta', deltaText: added, message: {role: 'assistant', content: text(full), timestamp: Date.now()}});
    agent('assistant', {text: full, delta: added});
  };
  if (part === 'start') {
    fake.state.activeRuns.add(runId);
    agent('lifecycle', {phase: 'start'});
    await gap();
  } else if (part === 'steps') {
    for (let i = from; i < from + steps && (!played || performance.now() < until); i += 1) {
      played += 1;
      const id = `lag_step_${i}`, command = `node --test tests/module-${i}.test.mjs`;
      say(`我接着看第 ${i} 个模块。`);
      if (brief) {   // 垫步数用：只要步骤在那儿，不演过程
        agent('tool', {phase: 'start', name: 'exec', toolCallId: id, args: {command}});
        agent('tool', {phase: 'result', name: 'exec', toolCallId: id, result: {content: text(`# pass 3`)}});
        await painted();
        continue;
      }
      await gap();
      const thought = `我先想第 ${i} 步：看一下模块 ${i} 的入口，再决定要不要改。`;
      agent('thinking', {text: thought.slice(0, 18), delta: thought.slice(0, 18)});
      await gap();
      agent('thinking', {text: thought, delta: thought.slice(18)});
      await gap();
      agent('tool', {phase: 'start', name: 'exec', toolCallId: id, args: {command}});
      await gap();
      let output = '';
      for (let line = 1; line <= 3; line += 1) {
        output += `ok ${line} - 第 ${i} 个模块的第 ${line} 项\n`;
        agent('tool', {phase: 'update', name: 'exec', toolCallId: id, partialResult: {content: text(output)}});
        await gap();
      }
      agent('tool', {phase: 'result', name: 'exec', toolCallId: id, result: {content: text(`${output}# pass 3\n# fail 0`)}});
      await gap();
    }
  } else if (part === 'reply') {
    const size = Math.ceil(reply.length / pieces);
    for (let at = 0; at < reply.length && (!played || performance.now() < until); at += size) {
      played += 1;
      say(reply.slice(at, at + size));
      await gap();
    }
  } else if (part === 'end') {
    fake.state.activeRuns.delete(runId);
    agent('lifecycle', {phase: 'end'});
    send('chat', {state: 'final', stopReason: 'stop', message: {role: 'assistant', content: text(window.__lagText), timestamp: Date.now()}});
    await gap();
  }
  return played;
}
