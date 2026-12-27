import {fileURLToPath} from 'node:url';
import {bootNativeBoard} from './native-metre-board.mjs';
const file = name => fileURLToPath(new URL('../../ui/injections/' + name, import.meta.url));
const PORT=30126, SESSION='agent:metre:contract';
export function view(overrides = {}) {
  const now = Date.now();
  return {
    ok: true, at: now,
    overview: {state: '在跑（1）', running: 2, limit: 8, returned: 0, failed: 0, parentRunning: true, paused: false, stopped: false},
    plan: {title: '契约', items: [{text: '一步', status: 'active'}]},
    sessions: [
      {key: 'agent:metre:subagent:gw1', title: '网关声部', role: 'coder', model: 'm', status: 'running', state: 'run', statusText: '在奏',
        startedAt: now - 60_000, lastActiveAt: now - 1000, spans: [{from: now - 60_000, to: now, kind: 'run'}]},
      {key: 'agent:metre:subagent:ext1', title: '外部声部', role: 'coder', model: 'm', status: 'running', state: 'run', statusText: '在奏',
        external: true, threadId: 'thr-ext1', startedAt: now - 60_000, lastActiveAt: now - 1000, spans: [{from: now - 60_000, to: now, kind: 'run'}]},
    ],
    pending: [{id: 'p1', title: 'Metre', kind: 'ask_user', text: '问你一件事', askedAt: now, sessionKey: 'agent:metre:subagent:gw1'}],
    timeline: [], raw: [], runtime: {},
    changes: [{title: '声部', files: [{path: 'src/a.js', added: 3, removed: 1}]}],
    ...overrides,
  };
}

// 开一页：假网关记下每次调用（window.__calls），按 cfg 给回答；返回 {tab, calls(), method(m)}。
export async function openBoardFixture(browser,{cfg = {}, mutate, mutateBoard, remount = false, noSession = false} = {}) {
  const tab = await browser.newPage({viewport: {width: 1440, height: 900}});
  await tab.route(`http://127.0.0.1:${PORT}/**`, (route) => route.fulfill({contentType: 'text/html', body: `<!doctype html><html data-laolao-mode="metre"><body style="margin:0">
<div class="shell" style="display:flex;height:100vh"><aside class="sidebar shell-nav" style="width:260px;flex:none"></aside>
<main style="flex:1;display:flex;flex-direction:column"><div class="chat-thread" style="flex:1"></div><div class="agent-chat__input" style="height:90px"></div></main></div></body></html>`}));
  await tab.goto(`http://127.0.0.1:${PORT}/chat${noSession ? '' : '?session=' + SESSION}`);
  await tab.evaluate((c) => {
    if(c.now!==undefined)Date.now=()=>c.now;
    // Native gateway.request(method,params) keeps timeout local rather than
    // putting it on the wire. Observe the actual synchronous setTimeout when
    // that request is sent, preserving the original 20s/12s assertions.
    let awaitingTimeout;
    const nativeSetTimeout=window.setTimeout.bind(window);
    window.setTimeout=(fn, delay, ...args)=>{
      if(awaitingTimeout){
        awaitingTimeout.timeout=delay;
        awaitingTimeout=null;
      }
      return nativeSetTimeout(fn,delay,...args);
    };
    window.__calls = []; window.__nav = []; window.__toasts = []; window.__wb = []; window.__fail = new Set(c.fail || []); window.__down = false;
    const mem = c.memory || [{id: 'm1', category: 'overview', categoryName: '概况', text: '一条记忆', pinned: false, updatedAt: 1}];
    window.__pinkieWorkbench = {open: (p, o) => { window.__wb.push({p, o}); return Promise.resolve(); }};
    window.__laolaoSidebar = {
      navigateSession: (k) => window.__nav.push(k), toast: (t) => window.__toasts.push(t),
      gwRequest: async (method, params, timeout) => {
        const call={method,params:JSON.parse(JSON.stringify(params||{})),timeout};
        window.__calls.push(call);
        if(['pinkie.metre.stopAll','pinkie.metre.resume'].includes(method))awaitingTimeout=call;
        if (window.__down) throw new Error('boom');
        if (method === 'pinkie.metre.memory' && !['stats','list','search'].includes(params?.action) && window.__memoryOutcome) {
          const outcome=window.__memoryOutcome;
          if(outcome==='reject'||outcome==='timeout')throw new Error(outcome==='reject'?'offline':'timeout');
          if(outcome==='false')return {ok:false};
        }
        if (window.__fail.has(method) || window.__fail.has(method + ':' + (params?.action || ''))) return {ok: false, error: '后端说不行'};
        if (method === 'pinkie.metre.board') return c.view;
        if (method === 'pinkie.fs.stat') return {stats: []};
        if (method === 'pinkie.metre.memory') {
          if (params.action === 'stats') return {ok: true, folder: '/p', name: 'p', byCategory: {overview: mem.length}, count: mem.length, known: 1};
          if (params.action === 'list' || params.action === 'search') return {ok: true, items: mem};
        }
        return {ok: true};
      },
    };
  }, {...cfg, view: cfg.view || view()});
  await bootNativeBoard(tab,{mutate,mutateBoard,remount});
  await tab.addStyleTag({path:file('laolao-metre-skin.css')});
  await tab.evaluate(() => window.__pinkieMetreBoard.open());
  if (!noSession) await tab.waitForFunction(() => document.getElementById('pk-metre-board-pending')?.dataset.metreState === 'live');
  return {
    tab,
    calls: () => tab.evaluate(() => window.__calls),
    called: async (method, pick) => (await tab.evaluate(() => window.__calls)).filter((c) => c.method === method && (!pick || pick(c))),
  };
}
export const rowOf = (tab, title) => tab.locator('.pk-mb-score__row', {hasText: title});
// 声部行里的按钮平时是透明的，鼠标移到行上才露出来；记忆行里的按钮平时是 display:none。所以都先 hover 再点，和真人一样。
export const actBtn = (tab, title, text) => rowOf(tab, title).locator('.pk-mb-act', {hasText: new RegExp('^' + text + '$')});
export const hoverRow = (tab, title) => rowOf(tab, title).hover();
export const memAct = async (tab, text) => { await tab.locator('.pk-mb-memory__list li').first().hover(); return tab.locator('.pk-mb-memory__acts .pk-mb-act', {hasText: text}); };
