// PLAN 2.8 状态词补全：每个类别一条用例（A3-2），四张文案表对齐（A3-4），看图 / 生图分开（A3-3），
// Windows 命令（WINDOWS-PROMPT 第四节：del、move、ren、Remove-Item、winget、Invoke-WebRequest）。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
// The classification implementation must come from the installed native bundle,
// never from the retired injection or an exported source helper.
let installed, server, browser, context, page, stagePage, nativeStageRows, nativeStageCalls;
test.before(async (t) => {
  t.after(async () => {
    try { await stagePage?.close(); await context?.close(); } finally {
      try { await browser?.close(); } finally {
        try { await server?.close(); } finally { installed?.cleanup(); }
      }
    }
  });
  const h = await import('./visual/lib/real-harness.mjs');
  installed = h.installRealControlUi({repoRoot: ROOT});
  // Work in an isolated test copy, never mutate the shared install cache.
  const controlUiDir = path.join(installed.runDir, 'native-tool-kind-control-ui');
  fs.cpSync(installed.controlUiDir, controlUiDir, {recursive: true});
  const index = path.join(controlUiDir, 'index.html');
  fs.writeFileSync(index, fs.readFileSync(index, 'utf8').replace(/<script\b[^>]*\bsrc=["'][^"']*laolao-tool-kind\.js[^"']*["'][^>]*>\s*<\/script>/gi, ''));
  server = await h.startRealUiServer({...installed, controlUiDir, repoRoot: ROOT, ports: [0]});
  browser = await h.launchRealBrowser(process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium');
  const fixture=await import('./helpers/native-cle-stage-fixture.mjs');
  ({nativeStageRows,nativeStageCalls}=fixture);
  stagePage=await fixture.openNativeCleStage(browser);
  ({context, page} = await h.openRealScenePage(browser, server.origin, 'home-project', 'day', {withHistory: true}));
  await page.waitForFunction(() => typeof window.__pinkieToolKind?.rowCallId === 'function' && typeof window.__laolaoToolStream?.refresh === 'function');
  assert.equal(await page.locator('script[src*="laolao-tool-kind.js"]').count(), 0, 'native API, not legacy script');
  assert.equal(await page.locator('script[src*="laolao-tool-stream.js"]').count(), 0, 'native tool-stream word table, not legacy script');
});

// Run pure API assertions inside the actual browser realm. Expected values stay
// in the test, and the native function objects never leave the page.
function nativeTest(name, fn) {
  test(name, async () => page.evaluate(({source, PLAN_KINDS}) => {
    const TK = window.__pinkieToolKind;
    const assert = {
      equal(actual, expected, label = '') {
        if (actual !== expected) throw Error(label + ': ' + JSON.stringify({actual, expected}));
      },
      deepEqual(actual, expected, label = '') {
        if (JSON.stringify(actual) !== JSON.stringify(expected)) throw Error(label + ': ' + JSON.stringify({actual, expected}));
      },
      ok(value, label = '') { if (!value) throw Error(label || 'expected truthy'); },
    };
    return new Function('TK', 'PLAN_KINDS', 'assert', 'return (' + source + ')()')(TK, PLAN_KINDS, assert);
  }, {source: fn.toString(), PLAN_KINDS}));
}


const PLAN_KINDS = ['create', 'write', 'delete', 'move', 'install', 'build', 'git', 'download', 'view', 'shot',
  'dispatch', 'wait', 'review', 'manage', 'models', 'memory'];

nativeTest('the shared table lists exactly the PLAN 2.8 categories', () => {
  assert.deepEqual(TK.KINDS, PLAN_KINDS);
  for (const k of PLAN_KINDS) {
    assert.ok(TK.ING[k], 'ING.' + k);
    assert.equal(typeof TK.DONE[k], 'function', 'DONE.' + k);
  }
});

nativeTest('commands are classified by their leading program, macOS and Windows alike', () => {
  const cases = [
    ['rm -rf build', 'delete'], ['del /q C:\\tmp\\a.txt', 'delete'], ['erase a.txt', 'delete'], ['rd /s /q out', 'delete'],
    ['Remove-Item -Recurse -Force .\\dist', 'delete'], ['trash ~/Desktop/old.png', 'delete'],
    ['mv a.txt b.txt', 'move'], ['move C:\\a.txt D:\\b.txt', 'move'], ['ren 旧名.txt 新名.txt', 'move'], ['Move-Item a b', 'move'], ['Rename-Item a b', 'move'],
    ['npm install left-pad', 'install'], ['pnpm add zod', 'install'], ['yarn', 'install'], ['pip install requests', 'install'],
    ['brew install ffmpeg', 'install'], ['winget install --id Git.Git', 'install'], ['choco install nodejs', 'install'],
    ['npm run build', 'build'], ['pnpm build', 'build'], ['make -j8', 'build'], ['cargo build --release', 'build'], ['dotnet build', 'build'], ['go build ./...', 'build'],
    ['git commit -m "x"', 'git'], ['git push origin HEAD', 'git'], ['git pull --rebase', 'git'], ['git fetch origin', 'git'],
    ['curl -O https://x/y.zip', 'download'], ['curl -L -o out.zip https://x', 'download'], ['wget https://x/y.zip', 'download'],
    ['Invoke-WebRequest -Uri https://x/y.zip -OutFile y.zip', 'download'], ['iwr https://x -OutFile y', 'download'],
    // 前缀：sudo、环境变量、cd 目录 &&、cmd /c、带路径的程序
    ['sudo rm /tmp/x', 'delete'], ['FOO=1 npm install', 'install'], ['cd C:\\proj && git push', 'git'], ['cmd /c del a.txt', 'delete'],
    ['C:\\Windows\\System32\\winget.exe install x', 'install'], ['"C:\\Program Files\\Git\\bin\\git.exe" commit -m x', 'git'],
  ];
  for (const [cmd, want] of cases) assert.equal(TK.ofCommand(cmd), want, cmd);
});

nativeTest('commands that cannot be told apart fall back (no guessing)', () => {
  for (const cmd of ['ls -la', 'git status', 'git log', 'curl https://x', 'Invoke-WebRequest https://x', 'npm test', 'node a.js', 'python -m http.server', 'echo hi', '']) {
    assert.equal(TK.ofCommand(cmd), '', cmd);
    assert.equal(TK.refine('exec', 'exec', {command: cmd}, null), 'exec', cmd);
  }
});

nativeTest('each PLAN 2.8 category has a case through refine / runKind', () => {
  const r = (base, name, args, trace) => TK.refine(base, name, args, trace);
  assert.equal(r('write', 'write', {path: 'a.txt'}, {created: true}), 'create');
  assert.equal(r('write', 'write', {path: 'a.txt'}, {created: false}), 'write');
  assert.equal(r('write', 'write', {path: 'a.txt'}, null), 'write', 'no backend record → the old word');
  assert.equal(r('exec', 'exec', {command: 'Remove-Item a.txt'}), 'delete');
  assert.equal(r('exec', 'exec', {command: 'ren a b'}), 'move');
  assert.equal(r('exec', 'exec', {command: 'winget install x'}), 'install');
  assert.equal(r('exec', 'exec', {command: 'npm run build'}), 'build');
  assert.equal(r('exec', 'exec', {command: 'git commit -m x'}), 'git');
  assert.equal(r('exec', 'exec', {command: 'Invoke-WebRequest u -OutFile f'}), 'download');
  assert.equal(r('read', 'read', {path: 'C:\\Users\\me\\图片\\截图 1.png'}), 'view');
  assert.equal(r('read', 'read', {path: 'notes.md'}), 'read');
  assert.equal(r('browse', 'browser', {action: 'screenshot'}), 'shot');
  assert.equal(r('computer', 'computer', {action: 'screenshot'}), 'shot');
  assert.equal(r('browse', 'browser', {action: 'navigate'}), 'browse');
  assert.equal(r('session', 'pinkie_session_start', {mode: 'project'}), 'dispatch');
  assert.equal(r('session', 'pinkie_session_message', {}), 'session');
  assert.equal(r('manage', 'pinkie_sessions', {}), 'manage');
  assert.equal(r('models', 'pinkie_models', {}), 'models');
  assert.equal(TK.runKind({metre: true, ended: true, childrenRunning: 2}), 'wait');
  assert.equal(TK.runKind({metre: true, woken: true}), 'review');
  assert.equal(TK.runKind({metre: false, ended: true, childrenRunning: 2}), '', 'only Metre waits on children');
  assert.equal(TK.runKind({metre: true, ended: true, childrenRunning: 0}), '');
});

nativeTest('A3-3: the image tool is "looking at a picture", image_generate is still "generating"', () => {
  assert.equal(TK.refine('image', 'image', {image: 'a.png'}), 'view');
  assert.equal(TK.refine('image', 'image_generate', {prompt: 'cat'}), 'image');
});
test('A3-3 native stage labels distinguish looking and generating', async () => {
  const verbs=await stagePage.evaluate(()=>window.Pinkie.cleStage.animation.VERB);
  assert.equal(verbs.image,'图片生成中');
  assert.equal(verbs.view,'正在看图片');
});

nativeTest('git says commit / push / pull while running', () => {
  assert.equal(TK.ing('git', 'git commit -m x'), '正在提交');
  assert.equal(TK.ing('git', 'git push'), '正在推送');
  assert.equal(TK.ing('git', 'git pull --rebase'), '正在拉取');
  assert.equal(TK.ing('git', {command: 'git fetch'}), '正在拉取');
});

nativeTest('done words name the file, Windows paths included (A3-9)', () => {
  assert.equal(TK.done('create', 'C:\\Users\\me\\项目\\新建 文件.txt'), '创建了 新建 文件.txt');
  assert.equal(TK.done('create', '~/proj/a.txt:1–20'), '创建了 a.txt');
  assert.equal(TK.done('write', '/Users/me/a.md'), '写入了 a.md');
  assert.equal(TK.done('delete', 'del /q D:\\旧\\a.txt'), '删除了 a.txt');
  assert.equal(TK.done('view', 'D:\\图\\截图 1.png'), '看了 截图 1.png');
  assert.equal(TK.done('dispatch', '项目模式'), '派给了 项目模式');
  assert.equal(TK.done('build', ''), '构建完成');
  assert.equal(TK.done('git', 'git push'), '已推送');
  assert.equal(TK.done('shot', ''), '截了一张图');
});

// ── A3-4：舞台、话术、工具流、状态条四张表 ──
function runStatusTable() {
  const window = {localStorage: {getItem() { return null; }, setItem() {}, removeItem() {}}};
  const document = {readyState: 'loading', hidden: false, addEventListener() {}, querySelector() { return null; }, querySelectorAll() { return []; }, documentElement: {dataset: {}}};
  vm.runInNewContext(read('ui/injections/laolao-run-status.js'), {window, document, localStorage: window.localStorage, console, URL, Map, Set, WeakMap, Date, Math, JSON, Promise, CustomEvent: class {}});
  return window.__pinkieRunStatus.TOOL_PHRASE;
}

test('A3-4: the four word tables cover the same categories', async () => {
  const snapshot = await page.evaluate(() => ({
    ING: window.__pinkieToolKind.ING,
    create: window.__pinkieToolKind.done('create', 'C:\\a\\新.txt'),
    view: window.__pinkieToolKind.done('view', 'shot.png'),
  }));
  const VERB=await stagePage.evaluate(()=>window.Pinkie.cleStage.animation.VERB);
  // The native finished wording is a function rather than a literal object.
  // Exercise every expected kind through the real finished stage row and
  // reject the generic fallback; this detects a missing case in the switch.
  const stageDone=[];
  for(const kind of PLAN_KINDS){
    const row=await nativeStageRows(stagePage,[{kind}]);
    assert.equal(row.count,1);
    assert.ok(row.label,`finished word: ${kind}`);
    if(!/用了 \d+ 个工具/.test(row.label))stageDone.push(kind);
  }
  const tables = {
    stage: Object.keys(VERB).filter(k=>PLAN_KINDS.includes(k)),
    stageDone,
    phrases: Object.keys(snapshot.ING),
    toolStream: await page.evaluate(() => Object.keys(window.__laolaoToolStream.KIND_CN)),
    runStatus: Object.keys(runStatusTable()),
  };
  for (const [name, keys] of Object.entries(tables)) assert.deepEqual([...keys].sort(), [...PLAN_KINDS].sort(), name);
  for (const k of PLAN_KINDS) assert.equal(VERB[k], snapshot.ING[k], 'VERB.' + k);
  const create=await nativeStageRows(stagePage,[{kind:'create',detail:'C:\\a\\新.txt'}]);
  assert.equal(snapshot.create,'创建了 新.txt');
  assert.equal(create.label,'创建了 新.txt：');
  assert.equal(create.detail,'C:\\a\\新.txt');
  assert.equal((await nativeStageRows(stagePage,[{kind:'create'},{kind:'create'},{kind:'create'}])).label,'创建了 3 个文件');
  const view=await nativeStageRows(stagePage,[{kind:'view',detail:'shot.png'}]);
  assert.equal(snapshot.view,'看了 shot.png');
  assert.equal(view.label,'看了 shot.png：');
  assert.equal(view.detail,'shot.png');
});

test('the native stage knows the new tools and head keeps only the actual consumers', async () => {
  const calls=await nativeStageCalls(stagePage,[{name:'pinkie_sessions'},{name:'pinkie_models'}]);
  assert.deepEqual(calls.map(row=>row.kind),['manage','models']);
  // A real tool trace independently refines a stored write call.
  await nativeStageCalls(stagePage,[{name:'write',args:{path:'fixture.txt'}}]);
  assert.equal(await stagePage.evaluate(()=>{
    window.Pinkie.cleStage.controller.handleToolTrace({callId:'contract-call-0',trace:{created:true}});
    return window.Pinkie.cleStage.controller.args['contract-call-0'].k;
  }),'create');
  const head=read('ui/injections/laolao-head.fragment.html');
  const at=s=>head.indexOf(s);
  assert.equal(at('laolao-tool-stream.js'),-1,'native tool stream needs no duplicate Product owner');
  assert.ok(at('laolao-run-status.js')>0);
  assert.equal(at('laolao-cle-stage.js'),-1,'native stage needs no duplicate Product owner');
  assert.equal(await page.locator('script[src*="laolao-phrases.js"]').count(),0);
  const labels=await page.evaluate(()=>window.__pinkieToolLabels);
  assert.equal(labels.pinkie_sessions,'整理会话');
  assert.equal(labels.pinkie_models,'看可用模型');
  assert.equal(labels.metre_memory,'项目记忆');
  assert.equal(labels.image,'看图片');
  assert.equal(labels.image_generate,'生成图片');
});

test('run status follows Metre sessions too and words a working run by its kind', () => {
  const src = read('ui/injections/laolao-run-status.js');
  assert.match(src, /const SESSION = \/\^agent:\(\?:main\|project\|thinking\|learning\|unrestricted\|metre\):\//);
  const window = {localStorage: {getItem() { return null; }, setItem() {}, removeItem() {}}};
  const document = {readyState: 'loading', hidden: false, addEventListener() {}, querySelector() { return null; }, querySelectorAll() { return []; }, documentElement: {dataset: {}}};
  vm.runInNewContext(src, {window, document, localStorage: window.localStorage, console, URL, Map, Set, WeakMap, Date, Math, JSON, Promise, CustomEvent: class {}});
  const api = window.__pinkieRunStatus;
  const T0 = 1_800_000_000_000;
  const plain = api.describe({now: T0 + 5000, conn: {online: true}, live: {active: true, state: 'working', tool: 'install', startedAt: T0}});
  assert.equal(plain.visible, false, 'a plain working run stays hidden (the process card says it)');
  assert.equal(plain.text, '碧琪在安装依赖…');
  const wait = api.describe({now: T0 + 5000, conn: {online: true}, live: {active: true, state: 'thinking', tool: 'wait', startedAt: T0}});
  assert.equal(wait.visible, true);
  assert.equal(wait.text, '在等子会话做完');
});

nativeTest('rowCallId finds the call id in both layouts (tool result rows and timeline rows)', () => {
  const messages = [
    {role: 'user', timestamp: 1},
    {role: 'assistant', timestamp: 1794647759985, content: [{type: 'text'}, {type: 'toolCall', id: 'call-a'}, {type: 'toolCall', id: 'call-b'}]},
  ];
  const doc = {querySelectorAll: (sel) => sel === 'openclaw-chat-pane' ? [{state: {chatMessages: messages}}] : []};
  const row = (messageId) => ({closest: () => ({dataset: {messageId}, closest: () => null, ownerDocument: doc})});
  const api = TK;
  assert.equal(api.rowCallId(row('tool:toolResult:chatcmpl-tool-9c7d')), 'chatcmpl-tool-9c7d');
  assert.equal(api.rowCallId(row('msg:assistant:1794647759985:1:timeline:tool:0:timeline:tool:0')), '', 'a text part is not a tool call');
  assert.equal(api.rowCallId(row('msg:assistant:1794647759985:1:timeline:tool:1')), 'call-a');
  assert.equal(api.rowCallId(row('msg:assistant:1794647759985:1:timeline:tool:2')), 'call-b');
  assert.equal(api.rowCallId(row('msg:assistant:1794647759985:7:timeline:tool:1')), 'call-a', 'index moved: found by unique timestamp');
  assert.equal(api.rowCallId(row('msg:assistant:42:1:timeline:tool:0')), '', 'unknown message → no guess');
});


nativeTest('row mapping accepts durable ids and result aliases but refuses ambiguous messages', () => {
  const first = {role: 'assistant', id: 'persisted-1', timestamp: 42, content: [
    {type: 'text', text: 'hello'}, {type: 'tool_use', toolCallId: 'call-one', name: 'read', input: {path: '1.png'}},
    {type: 'tool_result', tool_call_id: 'call-one', text: 'ok'},
  ]};
  const other = {role: 'assistant', id: 'persisted-2', timestamp: 42, content: [{type: 'toolCall', id: 'other'}]};
  const messages = [{role: 'user'}, first, other];
  const doc = {querySelectorAll: sel => sel === 'openclaw-chat-pane' ? [{state: {chatMessages: messages}}] : []};
  const row = messageId => ({closest: () => ({dataset: {messageId}, closest: () => null, ownerDocument: doc})});
  const api = TK;
  assert.equal(api.rowCallId(row('msg:persisted-1:timeline:tool:1')), 'call-one');
  assert.equal(api.rowCallId(row('msg:persisted-1:timeline:result:2')), 'call-one');
  assert.equal(api.rowCallId(row('msg:assistant:42:1:timeline:tool:1')), 'call-one');
  assert.equal(api.rowCallId(row('msg:assistant:42:7:timeline:tool:1')), '', 'duplicate timestamp with stale index is ambiguous');
  assert.equal(api.rowCallId(row('msg:persisted-2:timeline:tool:1')), '', 'out-of-range does not borrow another call');
});

nativeTest('a tool row in a split pane resolves against its own pane, not the first pane', () => {
  const first = {state: {chatMessages: [{role: 'assistant', timestamp: 42, content: [{type: 'toolCall', id: 'first-call'}]}]}};
  const second = {state: {chatMessages: [{role: 'assistant', timestamp: 42, content: [{type: 'toolCall', id: 'second-call'}]}]}};
  const doc = {querySelectorAll: sel => sel === 'openclaw-chat-pane' ? [first, second] : []};
  const host = {dataset: {messageId: 'msg:assistant:42:0:timeline:tool:0'}, ownerDocument: doc, closest: sel => sel === 'openclaw-chat-pane' ? second : null};
  const row = {closest: sel => sel === '[data-message-id]' ? host : null};
  assert.equal(TK.rowCallId(row), 'second-call');
});

test('retained stage uses the native classifier for a synthetic historical command trace', async () => {
  const h = await import('./visual/lib/real-harness.mjs');
  const scene = await h.openRealScenePage(browser, server.origin, 'long-conversation', 'day');
  try {
    const p = scene.page;
    await p.waitForFunction(() => window.__pinkieToolKind && window.__laolaoToolStream);
    assert.equal(await p.locator('script[src*="laolao-tool-kind.js"]').count(), 0);
    assert.equal(await p.locator('script[src*="laolao-tool-stream.js"]').count(), 0);
    // No actual tool is called; the fake gateway supplied a past exec result.
    await p.evaluate(() => window.dispatchEvent(new CustomEvent('pinkie:tool-trace', {
      detail: {callId: 'm5_call_exec_2', trace: {command: 'git push origin HEAD'}},
    })));
    // The current native timeline uses process cards, not the older activity-group layout.
    // A finished run starts folded into one line; its rows exist once it is opened.
    const process = p.locator('details.pinkie-process').first();
    await process.waitFor();
    assert.equal(await process.evaluate(el => el.open), false);
    await process.locator('> summary').click();
    const row = p.locator('.pinkie-process .chat-tool-msg-summary[data-tool-kind="git"]');
    await row.waitFor({state: 'attached', timeout: 10000});
    assert.equal(await row.evaluate(el => window.__pinkieToolKind.rowCallId(el)), 'm5_call_exec_2');
    assert.match(await row.locator('.cle-args').innerText(), /git push origin HEAD/);
    assert.equal(await p.evaluate(() => window.__laolaoToolStream.KIND_CN.git), 'git');
    assert.deepEqual(scene.pageErrors, []);
  } finally { await scene.context.close(); }
});
