// K4：用户看得到的内核名字是「C.le.」，不再是「CLE Kk」；关于页署名「C.le. 内核 <版本>」。
// 界面上不再出现 OpenClaw 或「第三方许可」弹窗，统一纯 C.le. 品牌。
// 技术名字（openclaw 包名、~/.openclaw、CLE_KK_* 环境变量、cle-kk 状态目录）不在这里检查，也不许改。
const {test,before,after} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

// 这些文件里出现的内核名字都会显示给用户（界面文字、通知、错误提示、控制台输出、用户文档）。
const USER_VISIBLE = [
  'app/super_pinkie.py',
  'app/windows_bridge.py',
  'desktop/macos/pinkie/Sources/MaterialPreview.swift',
  'desktop/macos/THIRD_PARTY_NOTICES.md',
  'ui/injections/laolao-settings-user.js',
  'ui/party/party.js',
  'services/party/server.py',
  'update.ps1',
  'update.sh',
  'README.md',
  'docs/CONTEXT-MANAGEMENT.md',
  'docs/FULL_APP.md',
  'docs/LIVE-PROGRESS.md',
  'docs/LONG-TERM-MEMORY.md',
  'docs/PARTY-SPACE.md',
  'docs/PROJECT-SCOPE.md',
  'docs/WINDOWS.md',
];

// 文件里其余的「CLE Kk」是注释、开发日志或给模型看的提示词，只检查这几行用户可见的文字。
const USER_VISIBLE_LINES = {
  'desktop/macos/pinkie/Sources/LauncherRuntime.swift': [/lastError = "[^"]*网关仍占用端口/],
  'desktop/macos/pinkie/Sources/LauncherServices.swift': [/lastError = "缺少 [^"]*桌面执行器/],
  'services/party/setup.py': [/print\('派对专属 Agent 已安装。'/],
  'services/roundtable/server.py': [/模型连接器'\)/, /圆桌调用的 [^']* Agent 配置'\)/, /本机 [^']* 执行器'\)/],
  'services/mode-architecture/memory.mjs': [/主模式的有效会话/],
  'services/mode-architecture/mode-architecture-core.mjs': [/主模式与基础/],
  'services/mode-architecture/watchdog-runtime.mjs': [/name: '[^']*续接'/],
  // 交付核对失败的原因会作为失败「原文」显示（laolao-message-actions.js），也会写进重试指令。
  'services/mode-architecture/clekk-supervisor.mjs': [/状态摘要不一致'/, /状态文件不可读'/, /审计日志正被写入/, /审计链断裂'/,
    /审计日志不可读：/, /状态不可验证'/, /正在继续核对真实执行结果'/],
  // L83：记忆工具 / computer 工具的报错会原样显示在工具卡片里，插件名显示在插件列表里，安装输出显示在安装窗口里。
  'services/mode-architecture/index.mjs': [/不属于 [^']* 主模式'/, /^\s*name: `.*执行控制层`,$/],
  'services/mode-architecture/computer-tool.mjs': [/桌面执行器尚未连接/, /桌面执行器端点格式无效'/, /桌面执行器端点不完整'/, /'通过 [^']* App 自带的本机桌面执行器/],
  'services/mode-architecture/openclaw.plugin.json': [/"name": "[^"]*执行控制层"/],
  'services/mode-architecture/setup.py': [/模式运行插件被配置禁用/, /模式隔离记忆、压缩重载/],
};

test('L83：mode-architecture 改用户可见名字时，内部技术名一个不动', () => {
  const index = read('services/mode-architecture/index.mjs');
  const manifest = JSON.parse(read('services/mode-architecture/openclaw.plugin.json'));
  assert.equal(manifest.id, 'pinkie-mode-architecture', '插件 id 是技术名');
  assert.match(index, /id: 'pinkie-mode-architecture',/);
  assert.match(read('services/mode-architecture/computer-tool.mjs'), /environment\.OPENCLAW_CUA_DRIVER_ENDPOINT/, '环境变量名不改');
  assert.match(index, /`CLE Kk plugin build=\$\{PLUGIN_BUILD\}/, '开发者日志 key 不改');
  assert.match(index, /`CLE Kk pending recovery failed:/);
  assert.match(index, /\bCleKkSupervisor\b/, '代码标识符不改');
  // Windows 包检查 index.mjs 里不能写死「C.le. 执行控制层」（build-win.ps1 / windows-self-contained），平台分支要保留。
  assert.doesNotMatch(index, /C\.le\. 执行控制层/);
  assert.match(index, /process\.platform === 'win32' \? 'Super Pinkie' : 'C\.le\.'\} 执行控制层`/);
  const setup = read('services/mode-architecture/setup.py');
  assert.match(setup, /plugin_id = "pinkie-mode-architecture"/);
});

const sourceLines = source => source.split(/\r?\n/);

test('K4：Windows 换行不影响行尾锚点，重复行和多余空格仍可识别', () => {
  const pattern = USER_VISIBLE_LINES['services/mode-architecture/index.mjs'].at(-1);
  const name = '  name: `C.le. 执行控制层`,';
  for (const eol of ['\n', '\r\n']) {
    const lines = sourceLines([name, name + ' ', name, ''].join(eol));
    assert.deepEqual(lines.filter(line => pattern.test(line)), [name, name]);
  }
});

test('K4：用户可见处不再出现「CLE Kk」', () => {
  for (const rel of USER_VISIBLE) {
    const hits = sourceLines(read(rel)).map((line, i) => line.includes('CLE Kk') ? `${rel}:${i + 1}` : '').filter(Boolean);
    assert.deepEqual(hits, [], `用户可见的文件里还有「CLE Kk」：${hits.join('、')}`);
  }
  for (const [rel, patterns] of Object.entries(USER_VISIBLE_LINES)) {
    const lines = sourceLines(read(rel));
    for (const pattern of patterns) {
      const matched = lines.filter((line) => pattern.test(line));
      assert.equal(matched.length, 1, `${rel} 里找不到（或不止一处）用户可见的行 ${pattern}`);
      assert.ok(matched[0].includes('C.le.') && !matched[0].includes('CLE Kk'), `${rel} 的用户可见文字没改成 C.le.：${matched[0].trim()}`);
    }
  }
});

let phraseBrowser, phrasePage, localizeSamples;
before(async()=>{
  const {launchRealBrowser}=await import('./visual/lib/real-harness.mjs');
  const helpers=await import('./helpers/native-phrases.mjs');
  phraseBrowser=await launchRealBrowser(process.env.PINKIE_IMAGE_UI_ENGINE||'chromium');
  phrasePage=await helpers.openNativePhrases(phraseBrowser);
  localizeSamples=helpers.localizeSamples;
});
after(async()=>{await phrasePage?.close();await phraseBrowser?.close();});

test('K4：界面把上游名字和旧名字都换成 C.le.，并仍认得旧名字', async () => {
  const inputs=['网关仪表盘','Gateway 令牌','Ask OpenClaw','问问 CLE Kk','Ask C.le.'];
  assert.deepEqual(await localizeSamples(phrasePage,inputs.map(value=>({value,chain:[['span','']]}))),
    ['C.le. 本地工作台','C.le. 访问令牌','问问碧琪','问问碧琪','问问碧琪']);
  const buttons=await phrasePage.evaluate(()=>{
    const root=document.createElement('div');document.body.append(root);
    try{
      const controls=['Ask OpenClaw','问问 CLE Kk','Ask C.le.'].map(value=>{
        const b=document.createElement('button');b.setAttribute('aria-label',value);root.append(b);return b;
      });
      window.Pinkie.phrases.localizeAddedSubtree(root);
      return controls.map(b=>[b.getAttribute('aria-label'),b.title,b.dataset.pinkieAskClekk]);
    }finally{root.remove();}
  });
  assert.deepEqual(buttons,Array(3).fill(['问问碧琪','问问碧琪','true']));
  await phrasePage.evaluate(()=>{document.title='OpenClaw Dashboard';});
  await phrasePage.waitForFunction(()=>document.title==='C.le. Dashboard');
  // All visible runtime labels are branded; technical/stored strings are separate.
  assert.equal(await phrasePage.evaluate(()=>document.body.innerText.includes('CLE Kk')),false);
  assert.match(read('ui/party/party.js'), /openclaw:'C\.le\.'/);
});

test('K4：关于页有「C.le. 内核 <版本>」，版本来自网关而不是写死，也不写上游名字', () => {
  const source = read('ui/injections/laolao-settings-user.js');
  const window = {};
  const document = {readyState: 'loading', addEventListener() {}};
  vm.runInNewContext(source, {window, document, URL, URLSearchParams, JSON, Object, Array, String, Boolean, Date, Number},
    {filename: 'laolao-settings-user.js'});
  const {kernelCredit} = window.__laolaoUserSettings;
  assert.equal(kernelCredit('2026.10.1'), 'C.le. 内核 2026.10.1');
  assert.equal(kernelCredit('9.9.9-test'), 'C.le. 内核 9.9.9-test');
  // 卡片里有这一行，并且和「版本」一起从网关报的版本刷新。
  const about = source.slice(source.indexOf('const aboutCard = card('), source.indexOf('const footer = element("footer"'));
  assert.match(about, /state\.kernelNote = element\("p", "pinkie-user-settings__soft-note", aboutCard, kernelCredit\(/);
  const sync = source.slice(source.indexOf('function syncVersion()'), source.indexOf('const tokenCount ='));
  assert.match(sync, /serverVersion/);
  assert.match(sync, /ownText\(state\.kernelNote, kernelCredit\(version\)\)/);
  assert.doesNotMatch(source, /C\.le\. 内核 \d/, '版本号不能写死在页面里');
});

test('K4：留在同一设置页，版本晚到或改变时关于页的两处文字一起刷新', () => {
  let poll, writes = 0;
  function label() {
    let value = '读取中…';
    return {
      get textContent() { return value; },
      firstChild: {
        nodeType: 3,
        get nodeValue() { return value; },
        set nodeValue(text) { value = text; writes++; },
      },
    };
  }
  const labels = {root: {hidden: true}, version: label(), kernelNote: label()};
  const shell = {context: {}};
  const toggle = {querySelectorAll: () => [{childNodes: [], getAttribute: () => 'true'}]};
  const document = {
    readyState: 'complete', addEventListener() {}, querySelectorAll: () => [],
    querySelector: selector => ({'.config-view-toggle': toggle, 'openclaw-app-shell': shell})[selector],
  };
  const window = {
    location: {pathname: '/settings', search: ''}, addEventListener() {},
    Pinkie: {domWatch: {poll(callback) { poll = callback; }}},
  };
  // 只替换建页步骤，保留页面自身的轮询和文字刷新；不创建其他设置控件或连接后端。
  const source = read('ui/injections/laolao-settings-user.js').replace('buildPage();', 'Object.assign(state, labels);');
  vm.runInNewContext(source, {window, document, labels}, {filename: 'laolao-settings-user.js'});
  function check(expected) {
    poll();
    assert.equal(labels.version.textContent, expected);
    assert.equal(labels.kernelNote.textContent, `C.le. 内核 ${expected}`);
  }
  check('暂不可用');
  shell.context.gateway = {snapshot: {hello: {server: {version: '1.2.3'}}}};
  check('1.2.3');
  shell.context.config = {current: {serverVersion: '2.3.4'}};
  check('2.3.4');
  const before = writes;
  check('2.3.4');
  assert.equal(writes, before, '版本未变不应重复写入文字节点');
  delete shell.context.config;
  check('1.2.3');
  shell.context = {};
  check('暂不可用');
});

test('K4：技术名字不带点', () => {
  // 新增的文件夹名、包名不许以点结尾（Windows 会去掉末尾的点）。
  for (const rel of ['services/party/server.py', 'ui/party/party.js']) {
    assert.doesNotMatch(read(rel), /['"]C\.le\.['"]\s*:/, `${rel} 不应把 C.le. 当作键名`);
  }
  assert.match(read('ui/party/party.js'), /openclaw:'C\.le\.'/, '派对成员 id 仍是 openclaw');
  assert.match(read('services/party/server.py'), /'openclaw': 'C\.le\.'/);
});

// K5-5: ui/runtime/ 与 patch/apply-brand-text.mjs 已迁入 cle-core 源码，仓库不再保留上游构建分块。
test('K4：仓库已清理 ui/runtime 历史分块，品牌文案由 cle-core 原生维护', () => {
  assert.equal(fs.existsSync(path.join(root, 'ui/runtime')), false);
});

test('K4：设置关于页与引擎台移除「第三方许可」UI，界面不出现任何第三方项目名', async () => {
  const {metreEngineOwnerCode,metreEngineCss}=await import('./helpers/native-metre-engine.mjs');
  const js=await metreEngineOwnerCode();const css=await metreEngineCss();
  assert.doesNotMatch(js, /NOTICES-BEGIN|NOTICES-END|mountNotices|pinkie:settings-notices|第三方许可|OpenClaw|T3 Tools/);
  assert.doesNotMatch(css, /\.pk-notices|第三方许可/);
  const settings = read('ui/injections/laolao-settings-user.js');
  assert.doesNotMatch(settings, /pinkie-user-settings__notices|pinkie:settings-notices|第三方许可/);
  const creditLine = settings.slice(settings.indexOf('const kernelCredit'), settings.indexOf('\n', settings.indexOf('const kernelCredit')));
  assert.doesNotMatch(creditLine.split('//')[0], /OpenClaw|MIT|T3|OpenMaus/i, '关于页署名的文字里不写任何第三方名字');
});

test('P199-A：build.sh / build-win.ps1 当年被 #54 占着延后的构建报错，现在已经改成 C.le.', () => {
  // build-win.ps1（原 #54 表格里的「内置传输补丁失败」一行）：OpenClaw 已换成 C.le.。
  const buildWin = read('build-win.ps1');
  assert.match(buildWin, /内置 C\.le\. 传输补丁失败/, 'build-win.ps1 的传输补丁失败提示要用 C.le.');
  assert.doesNotMatch(buildWin, /内置 OpenClaw 传输补丁失败/, '旧的 OpenClaw 提示不能再出现');
  // build.sh 的构建期报错（echo "error: ..." 这几行）现在只提「内核」/$OPENCLAW_ROOT（技术变量名，K4-3 不改），
  // 不再把 OpenClaw 当品牌词写进用户会看到的报错文字里。
  const buildSh = read('desktop/macos/build.sh');
  const errorLines = buildSh.split('\n').filter((line) => /echo\s+"error:/.test(line));
  assert.ok(errorLines.length > 0, 'build.sh 应该还有构建期 error 提示可检查');
  for (const line of errorLines) {
    assert.doesNotMatch(line, /(?<![A-Za-z0-9_$])OpenClaw(?![A-Za-z0-9_$])/, `build.sh 的报错不应再把 OpenClaw 当品牌词：${line.trim()}`);
  }
  assert.doesNotMatch(read('update.sh'), /CLE Kk/, 'update.sh 用户可见文字不再有 CLE Kk');
});
