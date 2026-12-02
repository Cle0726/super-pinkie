// 走查待复验：Metre 模式下用切换器切到别的模式，点了两次没切过去。
// 根因：switchMode 里 metreExit?.release() 绑在 Promise.all([playModeTransition(mode),
// resolveTargetSession(mode)]) 后面——resolveTargetSession 是真实的网关 RPC（sessions.list，
// 8s 超时），和转场动画本身无关。只要这次 RPC 慢，Metre 的离场谱纸（全屏 pointer-events:auto，
// 最高 z-index）就会在转场早就盖满新页面之后，继续多赖一段和画面毫无关系的时间，吞掉这段
// 时间里所有点击——用户看到的就是点了没反应，再点一次也没反应。
// laolao-metre-transition.js 开头注释写的设计意图是「盖满就该放手」，不是「等到会话也解析完」。
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../ui/injections/laolao-mode-switcher.js'), 'utf8');
const from = source.indexOf('  const switchMode = async');
const to = source.indexOf('\n  };\n', from);
assert.ok(from >= 0 && to > from, 'switchMode 必须还在');
const switchModeSource = source.slice(from, to) + '\n  };\n';

function harness() {
  const log = [];
  let released = false;
  // playModeTransition：转场很快就盖满新页面（模拟真实时序里动效远比网络快）。
  let resolveTransition;
  const transitionPromise = new Promise((resolve) => { resolveTransition = resolve; });
  // resolveTargetSession：模拟一次慢的网关 RPC（sessions.list），故意比转场慢得多。
  let resolveSession;
  const sessionPromise = new Promise((resolve) => { resolveSession = resolve; });

  const metreExitStub = {
    release: () => { released = true; log.push('metre-release'); },
  };

  const context = {
    URL, Promise,
    CustomEvent: class { constructor(type, init) { this.type = type; this.detail = init?.detail; } },
    window: {location: {href: 'http://127.0.0.1/chat?session=agent:metre:main'}, dispatchEvent() {}},
    document: {
      documentElement: {setAttribute() {}, removeAttribute() {}},
      querySelector: () => null,
    },
    localStorage: {setItem() {}, getItem() {}}, sessionStorage: {setItem() {}, removeItem() {}},
    activeMode: () => 'metre', closeMenu() {}, ensureModeUnlocked: async () => true,
    resolveTargetSession: async () => { log.push('session-requested'); await sessionPromise; log.push('session-resolved'); return 'agent:chat:main'; },
    rememberSession() {}, currentSessionKey: () => 'agent:metre:main', launchSelectionBurst() {},
    playModeTransition: async () => { log.push('transition-requested'); await transitionPromise; log.push('transition-covered'); return {overlay: {dataset: {}}}; },
    navigateWithinApp: () => { log.push('route'); return 'router'; },
    syncModePresentation() {}, flushPendingModePortraitFx() {},
    finishModeTransition: async () => { log.push('finish'); },
    modeFxReduced: () => true, motion: {frames: async () => {}},
    render: () => log.push('render'),
  };
  const api = vm.runInNewContext(`let switching = false, metreExit = {release: () => context_release()}, modeTransitionTargetId = null;
const storageKey = 'k', skipEntrySplashParam = 's', skipEntrySplashKey = 'sk', modeHandoffKey = 'mh';
${switchModeSource}
({switchMode});`, {...context, context_release: metreExitStub.release});
  return {log, released: () => released, switchMode: api.switchMode, resolveTransition, resolveSession};
}

test('Metre 退场谱纸要在转场盖满新页面后立刻放手，不能被 resolveTargetSession 的网关请求拖住', async () => {
  const mode = {id: 'chat', label: '唠嗑', phrases: ['…'], readyPhrase: '唠嗑', transition: '', sessionKey: 'agent:chat:main'};
  const h = harness();
  const promise = h.switchMode(mode);

  // 转场先盖满（动效完成）；会话 RPC 还在飞。
  h.resolveTransition();
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));

  assert.ok(h.released(),
    '转场已经盖满新页面时，Metre 的离场谱纸必须已经放手——不能等一次和画面无关的网关请求（resolveTargetSession）才拿掉');
  assert.ok(!h.log.includes('session-resolved'), '此刻会话 RPC 还没回来，这正是要验证的时序');

  h.resolveSession();
  await promise;
});
