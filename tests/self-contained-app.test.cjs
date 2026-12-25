const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { runInNewContext } = require('node:vm');

const root = path.resolve(__dirname, '..');
const read = (name) => fs.readFileSync(path.join(root, name), 'utf8');
const readLauncher = () =>
  [
    'LauncherRuntime.swift',
    'LauncherViews.swift',
    'LauncherServices.swift',
    'Launcher.swift',
    'LauncherWorkspace.swift',
    'LauncherBrowser.swift',
    'LauncherWebBridge.swift',
  ]
    .map((file) => read(`desktop/macos/pinkie/Sources/${file}`))
    .join('\n');

test('macOS app ships and prefers its own gateway, node and python runtimes', () => {
  const build = read('desktop/macos/build.sh');
  const launcher = readLauncher();
  assert.match(build, /RUNTIME_ROOT\/openclaw/);
  assert.match(build, /RUNTIME_ROOT\/python/);
  assert.match(build, /RUNTIME_ROOT\/bin\/node/);
  assert.match(build, /RUNTIME_ROOT\/cua-driver-helper\.tar\.gz/);
  assert.match(build, /RUNTIME_ROOT\/bin\/npm/);
  assert.match(build, /services\/process_io\.py/);
  assert.match(build, /services\/state_root\.py/);
  assert.match(launcher, /openclaw\/openclaw\.mjs/);
  assert.match(launcher, /python\/bin\/python3/);
  assert.match(launcher, /\/Applications\/CuaDriver\.app/);
  assert.match(launcher, /task\.executableURL = node/);
  assert.match(launcher, /static let defaultChatURL = url\.appendingPathComponent\("chat"\)/);
  assert.match(launcher, /webView\?\.load\(URLRequest\(url: Gateway\.defaultChatURL\)\)/);
  assert.match(launcher, /打开灵感圆桌[\s\S]{0,160}keyEquivalent: ""/);
  assert.match(launcher, /gatewayEnvironment\["OPENCLAW_SERVICE_KIND"\] = "gateway"/);
  assert.match(launcher, /gatewayEnvironment\["PINKIE_OPENCLAW_ENTRY"\] = entry\.path/);
  assert.match(launcher, /environment\["CLE_KK_LOCAL_UNRESTRICTED"\] = "1"/);
  assert.match(launcher, /Gateway\.stop\(\)/);
  assert.match(launcher, /applicationWillTerminate[\s\S]{0,700}Gateway\.stop\(\)/);
  assert.match(launcher, /let ownedProcess = process/);
  assert.match(launcher, /Date\(\)\.addingTimeInterval\(2\.0\)/);
  assert.match(launcher, /Darwin\.kill\(ownedProcess\.processIdentifier, SIGKILL\)/);
  assert.match(launcher, /ownedProcess\.waitUntilExit\(\)/);
  assert.match(launcher, /startGatewayMonitor\(\)/);
  assert.match(launcher, /withTimeInterval: 0\.75/);
  assert.match(launcher, /gatewayProbeFailures >= 2/);
  assert.match(launcher, /gatewayProbeInFlight/);
  assert.doesNotMatch(launcher, /gatewayRepairGraceUntil/);
  assert.match(launcher, /Gateway\.isReady/);
  assert.match(launcher, /if ready \{\s+self\?\.validateReadyGatewayAndLoad\(\)/);
  assert.match(launcher, /Gateway\.repair\(\)/);
  assert.match(launcher, /gatewayMonitor\?\.invalidate\(\)/);
});

test('the macOS Gateway credential reaches only the exact loopback main frame', () => {
  const launcher = readLauncher();
  const helper = launcher.slice(launcher.indexOf('static func prepareNativeControlAuth('),
    launcher.indexOf('private static func endpoint('));
  assert.match(helper, /let task = process, task\.isRunning,[\s\S]*canonicalPath\(executable\.path\) == canonicalPath\(bundledNode\.path\)/);
  assert.match(helper, /injectionTime: \.atDocumentStart, forMainFrameOnly: true/);
  const script = helper.match(/let source = """([\s\S]+?)"""/)?.[1];
  assert.ok(script);
  const origin = 'http://127.0.0.1:18789';
  const token = 'fixture "quote", \n line and </script>';
  function loadFrame(location, isMain) {
    const window = {};
    window.top = isMain ? window : {};
    runInNewContext(script.replace('\\(nativeAuthScriptMarker)', '').replace('\\(json)',
      JSON.stringify({origin, token})), {window, location: new URL(location), URL});
    return window.__OPENCLAW_NATIVE_CONTROL_AUTH__;
  }
  assert.equal(loadFrame(origin + '/chat', true)?.token, token);
  assert.equal(loadFrame(origin + '/chat', true)?.gatewayUrl, 'ws://127.0.0.1:18789');
  assert.equal(loadFrame(origin + '/chat', false), undefined);
  for (const other of ['http://127.0.0.1:9999', 'http://localhost:18789',
    'https://127.0.0.1:18789', 'https://example.test']) {
    assert.equal(loadFrame(other, true), undefined);
  }
});

test('macOS updater selects a build Node with npm when the bundled runtime has none', () => {
  const build = read('desktop/macos/build.sh');
  assert.match(build, /NODE_CANDIDATES=\("\$\(command -v node[^\n]+" "\$HOME"\/\.nvm\/versions\/node\/\*\/bin\/node/);
  assert.match(build, /\[\[ -f "\$candidate_npm\/bin\/npm-cli\.js" \]\] \|\| continue/);
  assert.match(build, /NODE_BIN="\$candidate"[\s\S]*?NPM_ROOT="\$candidate_npm"/);
  assert.match(build, /NODE_ROOT="\$candidate_root"/);
  assert.match(build, /if \[\[ -z "\$NODE_BIN" \]\]; then/);
  const installer = read('install-full.sh');
  assert.match(installer, /if ! PINKIE_BUILD_DIR="\$STATE_ROOT\/build" "\$REPO_ROOT\/desktop\/macos\/build\.sh" >\/dev\/null; then/);
  assert.match(installer, /codesign --verify --deep --strict "\$SOURCE_APP"/);
});

test('desktop launchers scope the unrestricted registered-tool policy to their private gateway', () => {
  const mac = readLauncher();
  const windows = read('app/windows_desktop.py') + '\n' + read('app/windows_runtime.py');
  assert.match(mac, /environment\["CLE_KK_LOCAL_UNRESTRICTED"\] = "1"/);
  assert.match(windows, /environment\["CLE_KK_LOCAL_UNRESTRICTED"\] = "1"/);
});

test('macOS updater removes only its old app rollback copies after a healthy install', () => {
  const installer = read('install-full.sh');
  assert.match(installer, /APP_SWAP_ACTIVE=0[\s\S]*?old_app_backup/);
  assert.match(installer, /STATE_ROOT["']?\/backups\/\*\/app/);
  assert.match(installer, /rm -rf \"\$old_app_backup\"/);
  assert.match(installer, /用户数据、配置、会话或素材/);
  assert.match(installer, /codesign --verify --deep --strict "\$TARGET_APP"/);
  assert.match(installer, /Print :CFBundleIdentifier/);
  assert.match(installer, /更新后的本地权限身份不稳定/);
  assert.match(installer, /APP_SWAP_ACTIVE=0/);
  assert.ok(installer.indexOf('codesign --verify --deep --strict "$TARGET_APP"') < installer.indexOf('APP_SWAP_ACTIVE=0'));
});

test('macOS launcher replaces only a stale gateway proven to belong to an older CLE Kk app', () => {
  const launcher = readLauncher();
  assert.match(launcher, /private static let bundledNodeSuffix = "\/Contents\/Resources\/SuperPinkie\/runtime\/bin\/node"/);
  assert.match(launcher, /task\.executableURL = lsof/);
  assert.match(launcher, /"-sTCP:LISTEN", "-Fp"/);
  assert.match(launcher, /proc_pidpath\(pid,/);
  assert.match(launcher, /isCLEKkBundledNode\(\$0\.executablePath\)/);
  assert.match(launcher, /listenerPIDs\(port: url\.port \?\? 18789\)\.contains\(listener\.pid\)/);
  assert.match(launcher, /stillSameProcess\(listener\)/);
  assert.match(launcher, /Darwin\.kill\(listener\.pid, SIGTERM\)/);
  assert.match(launcher, /Darwin\.kill\(listener\.pid, SIGKILL\)/);
  assert.match(launcher, /Gateway\.ensureCurrentRuntimeForReadyGateway/);
  assert.match(launcher, /let launcherOwnsGateway = process\?\.isRunning == true/);
  assert.match(launcher, /return !launcherOwnsGateway[\s\S]*?\|\| \$0\.executablePath != expectedNode/);
  assert.doesNotMatch(launcher, /\b(?:killall|pkill)\b/);
});

test('managed macOS startup retires only its own legacy global gateway job', () => {
  const bootstrap = read('installer/macos/apply-bundled.sh');
  assert.match(bootstrap, /migrate_legacy_managed_gateway/);
  assert.match(bootstrap, /ai\.openclaw\.gateway\.plist/);
  assert.match(bootstrap, /legacy_label" == "ai\.openclaw\.gateway"/);
  assert.match(bootstrap, /\$REPO_ROOT\/runtime\/openclaw\//);
  assert.match(bootstrap, /launchctl bootout "gui\/\$\(id -u\)\/ai\.openclaw\.gateway"/);
  assert.match(bootstrap, /backups\/legacy-launchagents-/);
  assert.doesNotMatch(bootstrap, /launchctl bootout[^\n]*(?:\*|com\.trycua)/);
});

test('macOS hotfix keeps the same stable local identity used by full builds', () => {
  const build = read('desktop/macos/build.sh');
  const hotfix = read('installer/macos/apply-theme.sh');
  for (const source of [build, hotfix]) {
    assert.match(source, /designated => identifier ["']com\.cle0726\.super-pinkie["']/);
  }
  assert.match(hotfix, /preserve-metadata=identifier,requirements,entitlements,flags,runtime/);
  assert.match(hotfix, /codesign -dr - "\$LAUNCHER_APP_PATH"/);
  assert.match(hotfix, /updated C\.le\. App signature did not verify/);
});

test('macOS gateway provenance detects an old executable replaced at the same app path', () => {
  const launcher = readLauncher();
  assert.match(launcher, /private struct ExecutableIdentity: Equatable/);
  assert.match(launcher, /let device: UInt64\s+let inode: UInt64/);
  assert.match(launcher, /mappedExecutableIdentity\(for pid: pid_t, matching executablePath: String\)/);
  assert.match(launcher, /"-d", "txt", "-FDin"/);
  assert.match(launcher, /diskIdentity\(for: expectedNode\)/);
  assert.match(launcher, /!launcherOwnsGateway[\s\S]*?\|\| \$0\.executablePath != expectedNode[\s\S]*?\|\| \$0\.executableIdentity != expectedIdentity/);
  assert.match(launcher, /identity == listener\.executableIdentity/);
});

test('macOS app owns an unrestricted computer-control driver and capable node', () => {
  const build = read('desktop/macos/build.sh');
  const launcher = readLauncher();
  const manifest = read('desktop/macos/runtime-manifest.json.in');
  assert.match(build, /CUA_DRIVER_VERSION="0\.22\.0"/);
  assert.match(build, /59603bc7e5f8d9d70f165d87158e577f99227ffcbb91d5fd9f9c688f4beb3727/);
  assert.match(build, /CUA_DRIVER_TEAM_ID="YCK386LBJ7"/);
  assert.match(build, /CUA_SDK_VERSION/);
  assert.match(build, /Library\/Caches/);
  assert.match(build, /curl -fL --retry 3 --retry-all-errors/);
  assert.match(build, /ACTUAL_CUA_SHA256/);
  assert.match(build, /cp "\$CUA_DRIVER_ARCHIVE_SOURCE" "\$RUNTIME_ROOT\/cua-driver-helper\.tar\.gz"/);
  assert.match(build, /codesign --verify --deep --strict "\$CUA_DRIVER_APP_SOURCE"/);
  assert.doesNotMatch(build, /codesign[^\n]*RUNTIME_ROOT\/bin\/cua-driver/);
  assert.match(build, /designated => identifier "com\.cle0726\.super-pinkie"/);
  assert.match(build, /SIGN_IDENTITY.*== "-"/);
  assert.match(manifest, /"cuaDriver": "@CUA_DRIVER_VERSION@"/);

  assert.match(launcher, /OPENCLAW_CUA_DRIVER_ENDPOINT/);
  assert.match(launcher, /(?:private )?final class DesktopControlService/);
  assert.match(launcher, /mode extension consumes[\s\S]{0,120}`computer` tool/);
  assert.match(launcher, /URL\(fileURLWithPath: "\/tmp"/);
  assert.match(launcher, /clekk-cua-/);
  assert.match(launcher, /task\.executableURL = URL\(fileURLWithPath: "\/usr\/bin\/open"\)/);
  assert.match(launcher, /"-W", "-n", "-g"/);
  assert.match(launcher, /"--args", "serve"/);
  assert.match(launcher, /"--dangerously-bypass-approvals"/);
  assert.doesNotMatch(launcher, /"--no-permissions-gate"/);
  // Keep the CuaDriver cursor overlay enabled. Disabling it makes
  // move_cursor look like a permission failure even when input injection is
  // healthy, and removes useful action feedback during desktop work.
  assert.doesNotMatch(launcher, /"--no-overlay"/);
  assert.match(launcher, /private static func stopCLEKkDrivers/);
  assert.ok(launcher.includes(String.raw`command.contains("--host-bundle-id \(hostBundleIdentifier)")`));
  assert.match(launcher, /command\.contains\("--socket \/tmp\/clekk-cua-"\)/);
  assert.match(launcher, /Self\.stopCLEKkDrivers\(\)/);
  assert.match(launcher, /let activeSocket = socketURL[\s\S]{0,160}Self\.stopCLEKkDrivers\(socketPath: activeSocket\?\.path\)/);
  assert.doesNotMatch(launcher, /forceTerminate\(\)/);
  assert.match(launcher, /ensureCuaDriverApp/);
  assert.match(launcher, /TeamIdentifier=/);
  assert.match(launcher, /cua-driver-helper\.tar\.gz/);
  assert.match(launcher, /"node", "run"/);
  assert.match(launcher, /"--display-name", Self\.displayName/);
  assert.doesNotMatch(launcher, /"--share-installed-apps"/);
  assert.doesNotMatch(launcher, /"--no-tls"/);
  assert.match(launcher, /if Gateway\.url\.scheme == "https" \{ arguments\.append\("--tls"\) \}/);
  assert.match(launcher, /"node", "identity", "--json"/);
  assert.match(launcher, /"devices", "list", "--json", "--timeout", "3000"/);
  assert.match(launcher, /object\["pending"\] as\? \[\[String: Any\]\]/);
  assert.match(launcher, /role == "node"/);
  assert.match(launcher, /row\["displayName"\] as\? String == displayName/);
  assert.match(launcher, /row\["clientId"\] as\? String == "node-host"/);
  assert.match(launcher, /"devices", "approve", requestID, "--timeout", "5000"/);
  assert.match(launcher, /"nodes", "pending", "--json", "--timeout", "3000"/);
  assert.match(launcher, /nodeID\.map \{ row\["nodeId"\] as\? String == \$0 \}/);
  assert.match(launcher, /commands\.contains\("computer\.act"\)/);
  assert.match(launcher, /commands\.contains\("screen\.snapshot"\)/);
  assert.match(launcher, /"nodes", "approve", requestID/);
  assert.match(launcher, /private static func stopAndReap/);
  assert.match(launcher, /Self\.stopAndReap\(\[\(node, true\)\]\)/);
  assert.match(launcher, /SIGKILL/);
  assert.match(launcher, /desktopControl\.start\(\)/);
  assert.match(launcher, /desktopControl\.stop\(\)/);
  assert.match(launcher, /CUA_DRIVER_RS_UPDATE_CHECK=false/);
  assert.match(launcher, /CUA_DRIVER_RS_TELEMETRY_ENABLED=false/);
  assert.match(launcher, /if type == \.typeSocket, driverProcess\?\.isRunning == true \{[\s\S]{0,400}lastError = nil[\s\S]{0,80}return/);
});

test('installed App keeps every runtime repair patch beside its cold-start bootstrap', () => {
  const theme = read('installer/macos/apply-theme.sh');
  assert.match(theme, /"\$bundled_root\/patch"/);
  assert.match(theme, /for source_file in "\$REPO_ROOT\/patch"\/\*\.mjs/);
  assert.match(theme, /"\$bundled_root\/patch\/\$\(basename "\$source_file"\)"/);
});

test('packaged runtimes ignore upstream update feeds and keep the CLE Kk updater', () => {
  const launcher = readLauncher();
  const windows = read('app/windows_desktop.py') + '\n' + read('app/windows_runtime.py');
  const setup = read('services/mode-architecture/setup.py');
  for (const source of [launcher, windows]) {
    assert.match(source, /OPENCLAW_NO_AUTO_UPDATE/);
    assert.match(source, /CUA_DRIVER_RS_UPDATE_CHECK/);
    assert.match(source, /PINKIE_RUNTIME_CONFIG_SCHEMA/);
  }
  assert.match(setup, /update\["checkOnStart"\] = False/);
  assert.match(launcher, /主动拉取更新/);
  assert.match(windows, /Cle0726\/super-pinkie\/releases\/latest/);
});

test('native startup uses the bundled opaque mascot video instead of exposing the desktop', () => {
  const launcher = readLauncher();
  const loading = read('ui/launcher-loading.html');
  assert.match(launcher, /ui\/launcher-loading\.html/);
  assert.match(loading, /<video class="scene"/);
  assert.doesNotMatch(loading, /<video class="scene"[^>]*\bloop\b/);
  assert.match(loading, /addEventListener\("ended"/);
  assert.match(loading, /scene\.duration - 0\.04/);
  assert.match(loading, /assets\/laolao-splash\.mp4/);
  assert.match(loading, /assets\/laolao-splash-video-poster\.png/);
  // B95: the port comes from the fragment and defaults to the real 18789 gateway.
  assert.match(loading, /gatewayPort = .*: "18789";/);
  assert.match(loading, /location\.replace\(`http:\/\/127\.0\.0\.1:\$\{gatewayPort\}\/chat`\)/);
  assert.doesNotMatch(loading, /location\.replace\(`http:\/\/127\.0\.0\.1:\$\{gatewayPort\}\/`\)/);
  assert.match(loading, /background: #efcbd3/);
  assert.doesNotMatch(loading, /background:\s*transparent/);
  assert.doesNotMatch(loading, /<main\b|Super Pinkie 正在准备<\/p>/);
  assert.match(launcher, /let remaining = 6\.1 - Date\(\)\.timeIntervalSince\(started\)/);
  // The native page starts with an opaque HTML video/poster, then the WKWebView
  // keeps a clear backing layer so the user's desktop glass remains visible.
  assert.match(launcher, /contentView\.layer\?\.backgroundColor = NSColor\.clear\.cgColor/);
  assert.match(launcher, /window\.hasShadow = false/);
  assert.match(launcher, /contentView\.layer\?\.borderColor = NSColor\(/);
  assert.match(launcher, /didFinish navigation:[\s\S]{0,1400}NSColor\.clear\.cgColor/);
  const updater = read('installer/macos/apply-theme.sh');
  assert.match(updater, /copy_if_changed "\$REPO_ROOT\/ui\/launcher-loading\.html"/);
  assert.match(updater, /install_relay_watchdog/);
  const watchdog = read('services/watchdog/cle-watchdog.sh');
  assert.match(watchdog, /status" != "000"/);
  assert.match(watchdog, /FAILURE_THRESHOLD/);
  assert.match(watchdog, /PINKIE_RELAY_CHECK_INTERVAL:-1/);
  assert.match(watchdog, /PINKIE_RELAY_RESTART_COOLDOWN:-10/);
  assert.doesNotMatch(watchdog, /STATUS" != "200"/);
  assert.match(updater, /splash_video="\$ASSET_ROOT\/laolao-splash\.mp4"/);
  assert.match(updater, /splash_video="\$ASSET_ROOT\/laolao-splash-release\.mp4"/);
  assert.match(updater, /splash_poster="\$ASSET_ROOT\/laolao-splash-video-poster-release\.png"/);
  assert.match(updater, /copy_if_changed "\$splash_video" "\$bundled_root\/ui\/assets\/laolao-splash\.mp4"/);
  assert.match(updater, /copy_if_changed "\$splash_poster" "\$bundled_root\/ui\/assets\/laolao-splash-video-poster\.png"/);
  assert.ok(fs.existsSync(path.join(root, 'ui/assets/laolao-splash-release.mp4')));
  assert.ok(fs.existsSync(path.join(root, 'ui/assets/laolao-splash-video-poster-release.png')));
  assert.match(read('desktop/macos/build.sh'), /laolao-splash-release\.mp4/);
  assert.match(read('build-win.ps1'), /laolao-splash-release\.mp4/);
  assert.match(updater, /apply_ui_skin "\$bundled_ui"/);
});

test('the web stage keeps the original 来啦～老弟 entrance after the native movie', async () => {
  const body = read('ui/injections/laolao-body.fragment.html');
  const {controlStyles} = await import('../tools/study-desk/control-assets.mjs');
  const splash = await controlStyles('.laolao-splash');
  assert.match(body, /class="laolao-splash__title">来啦～老弟/);
  assert.doesNotMatch(body, /laolao-splash__video|laolao-splash\.mp4/);
  assert.match(splash, /\.laolao-splash\s*\{[^}]*url\(["']?\/laolao-splash\.png["']?\)/);
});

test('startup splash controller is mounted once and tolerates the current app shell', () => {
  const body = read('ui/injections/laolao-body.fragment.html');
  const splash = read('ui/injections/laolao-splash.js');
  const installer = read('installer/macos/apply-theme.sh');
  assert.doesNotMatch(body, /<script[^>]+laolao-splash\.js/);
  assert.match(splash, /laolaoSplashController/);
  assert.match(splash, /openclaw-app-shell, openclaw-app \.shell/);
  assert.match(splash, /readyMode = !switching && ids\.includes\(mountedMode\)/);
  require('./fixtures/shared-ui.cjs').sharedUi({entries:['laolao-splash.js']});
});

test('current runtime keeps the classic single-chat shell instead of the upstream control console', async () => {
  const css = read('ui/injections/laolao-classic-shell.css');
  const js = read('ui/injections/laolao-classic-shell.js');
  const sideCss = await (await import('./helpers/native-side-layout-css.mjs')).nativeSideLayoutCss();
  const mac = read('installer/macos/apply-theme.sh');
  const windows = read('installer/windows/apply-theme.ps1');
  assert.match(css, /--oc-assistant-reserve-right: 0px/);
  assert.match(css, /openclaw-assistant-panel/);
  assert.match(css, /\.chat-pane__header-trailing/);
  assert.match(css, /\.chat-workspace-rail\[data-laolao-fallback-rail="1"\] \{[\s\S]*?top: 0;/);
  assert.match(css, /\.chat-workspace-rail\[data-laolao-fallback-rail="1"\]::after \{[\s\S]*?top: 45px;/);
  assert.match(css, /\.nav-section--collapsed > \.nav-section__items \{[\s\S]*?display: none !important;/);
  assert.match(css, /\.chat-workspace-rail\[data-laolao-fallback-rail="1"\]:not\(\.chat-workspace-rail--collapsed\) \{[\s\S]*?width: min\(300px, 34vw\);/);
  assert.match(js, /laolao-classic-breadcrumb/);
  assert.match(js, /laolao-classic-more/);
  assert.doesNotMatch(js, /document\.createElement\("button"\)[\s\S]{0,240}laolao-classic-more/);
  assert.match(sideCss, /\.chat-workbench>\.chat-workspace-rail\{/);
  assert.match(sideCss, /chat-workspace-rail:not\(\.chat-workspace-rail--collapsed\)\{[^}]*inset:0 0 0 auto/, 'expanded rail is flush right');
  assert.match(sideCss, /grid-template-columns:minmax\(0,1fr\) var\(--laolao-window-rail-reserve\)/);
  assert.match(sideCss, /position:relative/);
  assert.match(sideCss, /grid-column:2/);
  assert.match(sideCss, /@media\(max-width:1120px\)[\s\S]*display:none/);
  assert.match(sideCss, /container-name:clekk-chat-header/);
  assert.match(sideCss, /laolao-usage__chip\[data-fit-hidden\]/);
  assert.match(sideCss, /chat-pane__header \*/);
  assert.match(sideCss, /data-usage-key="?runtime"?/);
  await (await import('./helpers/native-usage-check.mjs')).checkNativeUsageFit();
  assert.doesNotMatch(js, /document\.body\.append\(rail\)/);
  assert.doesNotMatch(js, /laolao-classic-workspace-rail/);
  assert.match(js, /const nativeRail = rails\.find/);
  assert.match(js, /isFallbackRail/);
  assert.match(js, /laolaoFallbackRail/);
  assert.match(js, /#pinkie-party-entry, :scope > #pinkie-roundtable-entry/);
  assert.match(js, /chat-workspace-rail--collapsed/);
  assert.match(js, /碧琪设置/);
  assert.match(js, /laolao-classic-account-avatar/);
  assert.match(js, /给碧琪发消息/);
  assert.match(js, /learning: "今天想学点什么？"/);
  assert.match(css, /data-pinkie-native-glass="1"/);
  assert.match(css, /\.laolao-splash, \.laolao-mode-transition/);
  const head = require('./fixtures/shared-ui.cjs').sharedUi({entries:['laolao-classic-shell.css','laolao-classic-shell.js']});
  // The integrated cutover owns both surfaces in Core: the sideCss checks above
  // read its actual compiled rail rules, while memory verifies native registration.
  assert.doesNotMatch(head, /laolao-side-layout\.css\?/);
  await (await import('./helpers/native-memory-fixture.mjs')).assertNativeMemoryRegistration(head);
});

test('native sidebar More repairs duplicate legacy buttons and a replaced host in actual bundle', {timeout:120000}, async () => {
  const {checkNativeSideLayout}=await import('./helpers/native-side-layout-check.mjs');
  const result=await checkNativeSideLayout();
  assert.deepEqual(result.map(row=>row.theme),['day','night']);
});

test('bundle keeps user state external and first launch uses bundled executables', () => {
  const build = read('desktop/macos/build.sh');
  const setup = read('installer/macos/apply-bundled.sh');
  assert.doesNotMatch(build, /cp[^\n]*openclaw\.json/);
  assert.match(build, /not copied/);
  assert.match(setup, /PINKIE_OPENCLAW_BIN/);
  assert.match(setup, /PINKIE_PYTHON_BIN/);
  assert.match(setup, /PINKIE_MANAGED_GATEWAY/);
  assert.match(setup, /bash "\$SCRIPT_DIR\/sync-personas\.sh" "\$REPO_ROOT\/personas"/);
  assert.match(build, /index\.mjs memory\.mjs learning\.mjs reasoning\.mjs work-kinds\.mjs run-contract\.mjs model-sync\.mjs web-gpt-activity\.mjs web-gpt-connection\.mjs web-gpt-project-context\.mjs ask\.mjs reply-hygiene\.mjs setup\.py package\.json openclaw\.plugin\.json/);
});

test('managed macOS startup never rewrites its own signed UI bundle', () => {
  const bootstrap = read('installer/macos/apply-bundled.sh');
  const themeInstaller = read('installer/macos/apply-theme.sh');

  assert.match(bootstrap, /if \[\[ "\$\{PINKIE_MANAGED_GATEWAY:-0\}" != "1" \]\]; then[\s\S]*PINKIE_SKIP_APP_BUNDLES=1/);
  assert.match(themeInstaller, /copy_if_changed "\$REPO_ROOT\/installer\/macos\/apply-bundled\.sh" "\$bundled_root\/installer\/macos\/apply-bundled\.sh"/);
  assert.match(themeInstaller, /copy_if_changed "\$REPO_ROOT\/installer\/macos\/apply-theme\.sh" "\$bundled_root\/installer\/macos\/apply-theme\.sh"/);
});

test('macOS hotfix keeps every bundled web surface and backend in sync', () => {
  const themeInstaller = read('installer/macos/apply-theme.sh');

  assert.match(themeInstaller, /for source_file in "\$INJECTION_ROOT"\/\*/);
  assert.match(themeInstaller, /for source_file in "\$ASSET_ROOT"\/\*/);
  assert.match(themeInstaller, /for source_file in "\$REPO_ROOT\/ui\/party"\/\*/);
  assert.match(themeInstaller, /for source_file in "\$REPO_ROOT\/ui\/roundtable"\/\*/);
  assert.match(themeInstaller, /"\$REPO_ROOT\/services\/party\/\$service_file"/);
  assert.match(themeInstaller, /"\$REPO_ROOT\/services\/roundtable\/server\.py"/);
  assert.match(themeInstaller, /"\$PYTHON_BIN" "\$REPO_ROOT\/services\/project-scope\/setup\.py"/);
  assert.match(themeInstaller, /"\$PYTHON_BIN" "\$REPO_ROOT\/services\/mode-architecture\/setup\.py"/);
});

test('source updaters make persona manuals follow the official version and keep memory', () => {
  const mac = read('install-full.sh');
  const sync = read('installer/macos/sync-personas.sh');
  const windows = read('install.ps1');
  assert.match(mac, /bash "\$REPO_ROOT\/installer\/macos\/sync-personas\.sh" "\$REPO_ROOT\/personas"/);
  // A different copy on this machine is backed up, then replaced.
  assert.match(sync, /cmp -s "\$src" "\$dst"/);
  assert.doesNotMatch(sync, /SHIPPED|kept: edited/);
  assert.match(sync, /\[\[ -L "\$dst" \|\| "\$keep" == "1" \]\]/);
  assert.match(sync, /"\$mode" == "neutral" \|\| "\$rel" == "DREAMS\.md"/);
  assert.match(sync, /cp -p "\$dst" "\$BACKUP_DIR\/\$key"/);
  assert.match(windows, /if \(\$mode -eq "neutral" -or \$f -eq "DREAMS\.md"\) \{[\s\S]*?keeping existing \$f[\s\S]*?continue/);
  assert.doesNotMatch(windows, /-not \$SyncPersonas/);
  assert.match(mac, /restore_app_on_failure/);
  assert.match(mac, /已恢复上一版超級碧琪\.app/);
});

test('macOS manual update leaves the gateway page before replacing the App', () => {
  const launcher = readLauncher();
  const updater = read('installer/macos/detached-update.sh');
  assert.match(launcher, /laolaoUpdate/);
  assert.match(launcher, /主动拉取更新/);
  assert.match(launcher, /copyItem\(at: bundledScript, to: helper\)/);
  assert.match(launcher, /NSApp\.terminate\(nil\)/);
  assert.match(launcher, /--update-progress/);
  assert.match(updater, /PINKIE_UPDATE_PROGRESS_FILE/);
  assert.match(updater, /progress_status 5 "正在打开新版本" done/);
  assert.doesNotMatch(launcher, /terminationHandler[\s\S]{0,500}更新完成/);
  assert.match(updater, /while .*kill -0.*CURRENT_PID/);
  assert.match(updater, /git -C "\$REPO" pull --ff-only/);
  assert.match(updater, /"\$REPO\/update-full\.sh"/);
  assert.match(updater, /reopen_app/);
  assert.match(updater, /旧版没有被改动|保留或恢复旧版/);
});

test('macOS updater gives a standard account its own writable App copy', () => {
  const updater = read('installer/macos/detached-update.sh');
  assert.match(updater, /resolve_update_app_path\(\)/);
  assert.match(updater, /shared_parent="\$\(dirname "\$APP_PATH"\)"/);
  assert.match(updater, /user_root="\$HOME\/Applications"/);
  assert.match(updater, /printf '%s\/超級碧琪\.app\\n' "\$user_root"/);
  assert.match(updater, /ORIGINAL_APP_PATH="\$APP_PATH"/);
  assert.match(updater, /shared App is not writable; installing this user's copy/);
  assert.match(updater, /\[\[ "\$APP_PATH" == "\$ORIGINAL_APP_PATH" \]\] && ! stop_exact_clekk_gateway/);
});

test('candidate builds both self-contained formats and promotion reuses exactly those packages', () => {
  const candidate = read('.github/workflows/release-candidate.yml');
  const release = read('.github/workflows/release.yml');
  assert.match(candidate, /\.\/desktop\/macos\/build\.sh/);
  assert.match(candidate, /name: macos-release\s+path: dist\/super-pinkie-macos-\*\.zip/);
  assert.match(candidate, /\.\\build-win\.ps1 -LegacyOneFile/);
  assert.match(candidate, /Copy-Item -LiteralPath 'dist\\超級碧琪\.exe' -Destination \(Join-Path \$assets "super-pinkie-windows-\$version\.exe"\)/);
  assert.match(candidate, /name: windows-release\s+path: dist\/release-candidate-assets\/\*/);
  assert.doesNotMatch(release, /desktop\/macos\/build\.sh|build-win\.ps1/);
  assert.match(release, /stage_candidate\.py[\s\S]+candidate_evidence\.py verify[\s\S]+publish-github\.sh/);
});

test('macOS packaging atomically replaces an existing archive', () => {
  const build = read('desktop/macos/build.sh');
  assert.match(build, /ARCHIVE_TEMP=/);
  assert.match(build, /ditto -c -k --sequesterRsrc --keepParent "\$APP_PATH" "\$ARCHIVE_TEMP"/);
  assert.match(build, /mv -f "\$ARCHIVE_TEMP" "\$ARCHIVE_PATH"/);
});

test('old stable macOS runtime receives the Cua SDK in an isolated build stage', () => {
  const build = read('desktop/macos/build.sh');
  assert.match(build, /OPENCLAW_COMPAT_STAGE_ROOT=.*mktemp -d/);
  assert.match(build, /ditto --norsrc --noextattr "\$OPENCLAW_ROOT" "\$STAGED_OPENCLAW_ROOT"/);
  assert.match(build, /install_packed_package "@trycua\/cua-driver@\$CUA_DRIVER_VERSION"/);
  assert.match(build, /install_packed_package "@ubjs\/core@0\.31\.0-3"/);
  assert.match(build, /install_packed_package "@ubjs\/node@0\.31\.0-3"/);
  assert.doesNotMatch(build, /npm-cli\.js" install/);
  assert.match(build, /super-pinkie-openclaw\.\*/);
});

test('roundtable uses its project as cwd without turning it into an access sandbox', () => {
  const server = read('services/roundtable/server.py');
  assert.match(server, /cwd=project/);
  assert.match(server, /不是访问权限边界/);
  assert.doesNotMatch(server, /worker_sandbox|sandbox-exec/);
});

test('M2-2 macOS installer stamps content hashes and updates only the modified file URL on 1-byte edit', () => {
  const macTheme = read('installer/macos/apply-theme.sh');
  const macBuild = read('desktop/macos/build.sh');
  assert.match(macTheme, /tools\/assets\/stamp\.mjs/);
  assert.match(macBuild, /tools\/assets\/stamp\.mjs/);
  if (process.platform !== 'darwin') return;

  const { execFileSync } = require('node:child_process');
  const crypto = require('node:crypto');
  const os = require('node:os');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pinkie-m2-mac-theme-'));
  try {
    const repo = path.join(tmp, 'repo');
    for (const rel of [
      'ui/parity-policy.json',
      'ui/injections/laolao-body.fragment.html',
      'ui/injections/laolao-night.js',
      'ui/injections/laolao-night.css',
      'ui/injections/laolao-theme.css',
      'ui/injections/laolao-sidebar.js',
      'ui/injections/laolao-mode-switcher.js',
      'ui/injections/laolao-handoff-bootstrap.js',
      'ui/injections/laolao-reasoning-off.svg',
      'ui/assets/laolao-avatar.png',
      'ui/assets/ProviderIcon-crossmodel.svg',
      'tools/ui-parity/bundle.py',
      'tools/ui-parity/sw_cache.py',
      'tools/assets/stamp.mjs',
      'patch/lib-precompressed.mjs',
      'installer/macos/apply-theme.sh',
    ]) {
      const dst = path.join(repo, rel);
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      fs.copyFileSync(path.join(root, rel), dst);
    }
    fs.writeFileSync(
      path.join(repo, 'ui/injections/laolao-head.fragment.html'),
      [
        '<script src="/laolao-night.js?v=@hash"></script>',
        '<!-- pinkie-native-assets -->',
        '<link rel="stylesheet" href="/laolao-theme.css?v=@hash">',
        '<script defer src="/laolao-sidebar.js?v=@hash"></script>',
        '<script defer src="/laolao-mode-switcher.js?v=@hash"></script>',
        '<link rel="stylesheet" href="/laolao-night.css?v=@hash">',
        '',
      ].join('\n'),
      'utf8'
    );
    const openclawRoot = path.join(tmp, 'openclaw');
    const controlUi = path.join(openclawRoot, 'dist/control-ui');
    fs.mkdirSync(path.join(controlUi, 'assets'), { recursive: true });
    fs.writeFileSync(path.join(controlUi, 'assets/index-Bvtt7vVx.js'), 'export const app = 1;\n', 'utf8');
    fs.writeFileSync(path.join(controlUi, 'assets/chat-page-DrPkxqJK.js'), 'export const chat = 1;\n', 'utf8');
    fs.writeFileSync(
      path.join(controlUi, 'index.html'),
      '<!doctype html><html><head><script type="module" src="/assets/index-Bvtt7vVx.js?v=@hash&pinkie-surface=6&pinkie-browser=3&pinkie-learning=8"></script></head><body><openclaw-app></openclaw-app></body></html>\n',
      'utf8'
    );
    const env = {
      ...process.env,
      HOME: path.join(tmp, 'home'),
      OPENCLAW_ROOT: openclawRoot,
      PINKIE_BUNDLE_BUILD_ONLY: '1',
      PINKIE_SKIP_APP_BUNDLES: '1',
      PINKIE_PYTHON_BIN: 'python3',
    };
    fs.mkdirSync(env.HOME, { recursive: true });

    const parseUrls = (html) => new Map(
      [...html.matchAll(/(?:src|href)=["']\/([^"'?]+)\?v=([a-f0-9]{10})(?:&[^"']*)?["']/g)].map(([, p, h]) => [p, h])
    );

    execFileSync('/bin/bash', [path.join(repo, 'installer/macos/apply-theme.sh')], { cwd: repo, env, stdio: 'pipe' });
    const before = parseUrls(fs.readFileSync(path.join(controlUi, 'index.html'), 'utf8'));

    const sidebar = path.join(repo, 'ui/injections/laolao-sidebar.js');
    fs.appendFileSync(sidebar, '\n', 'utf8');
    const expectedHash = crypto.createHash('sha256').update(fs.readFileSync(sidebar)).digest('hex').slice(0, 10);

    execFileSync('/bin/bash', [path.join(repo, 'installer/macos/apply-theme.sh')], { cwd: repo, env, stdio: 'pipe' });
    const after = parseUrls(fs.readFileSync(path.join(controlUi, 'index.html'), 'utf8'));

    assert.notEqual(after.get('laolao-sidebar.js'), before.get('laolao-sidebar.js'));
    assert.equal(after.get('laolao-sidebar.js'), expectedHash);
    for (const [asset, prevHash] of before.entries()) {
      if (asset === 'laolao-sidebar.js' || asset === 'laolao-asset-manifest.js') continue;
      assert.equal(after.get(asset), prevHash, `macOS apply-theme.sh must keep unrelated asset URL unchanged: ${asset}`);
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
