const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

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

const between = (source, start, end) => {
  const from = source.indexOf(start);
  const to = source.indexOf(end, from + start.length);
  assert.notEqual(from, -1, `missing start marker: ${start}`);
  assert.notEqual(to, -1, `missing end marker: ${end}`);
  return source.slice(from, to);
};

test('workspace dock defaults to its mode root and rejects other-mode or subagent sessions', () => {
  const launcher = readLauncher();
  const expected = {
    chat: 'agent:main:main',
    project: 'agent:project:main',
    thinking: 'agent:thinking:main',
    learning: 'agent:learning:main',
    unrestricted: 'agent:unrestricted:main',
  };

  for (const [mode, session] of Object.entries(expected)) {
    assert.match(launcher, new RegExp(`"${mode}":\\s*"${session}"`));
  }

  const dock = between(
    launcher,
    'func openWorkspaceDock(',
    '@objc func closeWorkspaceDock'
  );
  assert.match(dock, /let canonicalSession = workspaceSessions\[requestedModeID\]/);
  assert.match(dock, /let targetSession = requestedSessionKey \?\? canonicalSession/);
  assert.match(dock, /guard isWorkspaceSession\(targetSession, for: requestedModeID\) else \{ return \}/);
  assert.match(dock, /chatURL\(sessionKey: targetSession, docked: true\)/);
  const validator = between(launcher, 'func isWorkspaceSession(', 'func chatURL(');
  assert.match(validator, /sessionKey\.hasPrefix\(prefix\)/);
  assert.match(validator, /!sessionKey\.contains\(":subagent:"\)/);
});

test('workspace dock is a full-height companion split in the same native window, not another runtime', () => {
  const launcher = readLauncher();
  const dock = between(
    launcher,
    'func openWorkspaceDock(',
    '@objc func closeWorkspaceDock'
  );

  assert.match(launcher, /(?:private )?var companionWebView: WKWebView\?/);
  assert.match(dock, /let companion = makeChatWebView\(docked: true\)/);
  assert.match(dock, /contentView\.addSubview\(panel\)/);
  assert.match(dock, /companionWebView = companion/);
  assert.doesNotMatch(dock, /let header = NSView/);
  assert.doesNotMatch(dock, /NSButton\(title: "×"/);
  assert.match(dock, /companion\.topAnchor\.constraint\(equalTo: panel\.topAnchor\)/);
  assert.doesNotMatch(dock, /panel\.layer\?\.maskedCorners/);
  // The split tears down the full-size constraints through the layout engine
  // (one deactivate call) inside the shared layout rebuild, then re-activates
  // whichever arrangement applies. Reusing an existing dock only re-routes it.
  assert.match(launcher, /NSLayoutConstraint\.deactivate\(chatLayoutConstraints \+ browserLayoutConstraints \+ primaryFullSizeConstraints\)/);
  assert.match(launcher, /NSLayoutConstraint\.activate\(primaryFullSizeConstraints\)/);
  // The split geometry lives in the shared layout rebuild, expressed against
  // the primary WebView's anchors.
  assert.match(launcher, /companion\.leadingAnchor\.constraint\(equalTo:primary\.trailingAnchor,constant:-1\)/);
  assert.match(launcher, /companion\.widthAnchor\.constraint\(equalTo:primary\.widthAnchor\)/);
  assert.match(launcher, /splitMinimumSize/);
  assert.doesNotMatch(dock, /\bNSWindow\s*\(/);
  assert.doesNotMatch(dock, /Gateway\.(?:start|stop|repair)\s*\(/);
  assert.doesNotMatch(dock, /DesktopControlService\s*\(/);
});

test('split close action lives in the existing primary dock picker, not a second-pane title bar', () => {
  const mode = read('ui/injections/laolao-mode-switcher.js');
  assert.match(mode,/const closeWorkspaceDock = \(\) =>/);
  assert.match(mode,/bridge\.postMessage\(\{ action: "close" \}\)/);
  assert.match(mode,/hasPrimaryWorkspaceSplit\(\)[\s\S]*?关闭右侧分屏/);
});

test('docked companion route carries an explicit no-splash marker', () => {
  const launcher = readLauncher();
  const splash = read('ui/injections/laolao-splash.js');
  const urlBuilder = between(launcher, 'func chatURL(', 'func trustedFrame');

  assert.match(urlBuilder, /URLQueryItem\(name: "session", value: sessionKey\)/);
  assert.match(urlBuilder, /URLQueryItem\(name: "laolao-dock", value: "1"\)/);
  assert.match(launcher, /data-laolao-workspace-dock/);
  // A dock joins an already open native App. It must not hide its second
  // workspace behind the first-entry video/splash controller.
  assert.match(splash, /laolao-dock/);
  assert.match(splash, /(?:const|let)\s+docked\s*=\s*url\.searchParams\.get\(['"]laolao-dock['"]\)\s*===\s*['"]1['"]/);
  assert.match(splash, /if \(docked\)[\s\S]{0,700}(?:splash\.remove\(\)|leave\(false\)|is-leaving)/);
});

test('split keeps the menu as an overlay and leaves real workspace controls visible', async () => {
  const {nativeSubtractionRules,selectorParts,withSubtractionPage} = await import('./helpers/native-subtraction-css.mjs');
  const launcher = readLauncher();
  const scoped = (await nativeSubtractionRules()).filter(rule => ['workspace-split','workspace-dock','browser-workspace'].every(key => rule.selector.includes('data-laolao-'+key)));
  const requireRule = (suffix, declarations) => assert.ok(scoped.some(rule =>
    selectorParts(rule.selector).some(part => part.endsWith(suffix)) && Object.entries(declarations).every(([key,value]) => rule.decl[key] === value)), suffix+' '+JSON.stringify(declarations));
  assert.ok(scoped.some(rule => selectorParts(rule.selector).some(part=>part.endsWith('.shell.shell--chat')) && /^minmax\(0(?:px)?,\s*1fr\)$/.test(rule.decl['grid-template-columns']||'')), 'one-column split grid');
  requireRule(' .sidebar', {display:'flex',position:'absolute','z-index':'80'});
  requireRule(' .sidebar.sidebar--collapsed',{display:'none'});
  requireRule(' .shell-nav-backdrop',{display:'none','pointer-events':'none'});
  requireRule('.chat-workbench > .chat-workspace-rail',{display:'flex'});
  assert.ok(scoped.some(rule => rule.decl['--laolao-window-rail-reserve']==='44px'));
  await withSubtractionPage(async(page,css)=>{
    for(const mode of ['workspace-split','workspace-dock','browser-workspace']){
      await page.setContent(`<!doctype html><html data-theme="light" data-laolao-mode="chat" data-laolao-classic-shell="1" data-laolao-${mode}="1"><head><style>${css}</style></head><body><div class="shell shell--chat shell--nav-drawer-open"><header class="topbar"></header><div class="shell-nav"><aside class="sidebar"><button>menu</button></aside><div class="shell-nav-backdrop"></div></div><main class="content"><div class="chat-workbench"><div class="chat-workbench__main"></div><aside class="chat-workspace-rail"><button>rail</button></aside></div></main></div></body></html>`);
      const state=await page.evaluate(()=>{
        const css=selector=>getComputedStyle(document.querySelector(selector));
        const columns=css('.shell').gridTemplateColumns.split(' ').map(parseFloat);
        const shell=document.querySelector('.shell');
        const contentWidth=shell.clientWidth-parseFloat(css('.shell').paddingLeft)-parseFloat(css('.shell').paddingRight);
        if(columns.length!==1 || Math.abs(columns[0]-contentWidth)>1)throw Error('split must occupy its full single content track: '+columns+' vs '+contentWidth);
        const open={columns:columns.length,wrapper:css('.shell-nav').position,sidebar:css('.sidebar').display,stack:css('.shell-nav').zIndex,backdrop:css('.shell-nav-backdrop').display,pointer:css('.shell-nav-backdrop').pointerEvents,rail:css('.chat-workspace-rail').display,reserve:css('html').getPropertyValue('--laolao-window-rail-reserve').trim()};
        document.querySelector('.sidebar').classList.add('sidebar--collapsed');
        return {...open,collapsed:css('.sidebar').display};
      });
      assert.deepEqual(state,{columns:1,wrapper:'absolute',sidebar:'flex',stack:'80',backdrop:'none',pointer:'none',rail:'flex',reserve:'44px',collapsed:'none'},mode+' effective overlay/one-column/rail contract');
    }
  });
  // Split state is persisted through one helper so set/clear cannot drift:
  // keep(key, on) writes '1' or removes the key.
  assert.match(launcher, /const keep=\(key,on\)=>on\?sessionStorage\.setItem\(key,'1'\):sessionStorage\.removeItem\(key\)/);
  assert.match(launcher, /keep\('laolao-primary-workspace-split',/);
});

test('session navigation clears a stale mobile drawer in single and split windows', () => {
  const sidebar = read('ui/injections/laolao-sidebar.js');
  assert.match(sidebar, /function closeNavigationDrawer\(restoreFocus=false\)/);
  assert.match(sidebar, /host\.closeNavDrawer\(\{restoreFocus:restoreFocus===true\}\)/);
  assert.match(sidebar, /shell\.navigate\('chat',\{search\}\)/);
  assert.match(sidebar, /\.shell\.shell--nav-drawer-open/);
  assert.match(sidebar, /closeNavigationDrawer\(\);\s*const current=new URL\(window\.location\.href\)/);
  assert.match(sidebar, /target\.closest\('\.shell-nav a\[href\*="session="\]'\)/);
  assert.match(sidebar, /pinkie:app-foreground',closeNavigationDrawer/);
});

test('native bridge always routes companion messages back to their source WKWebView', () => {
  const launcher = readLauncher();
  const handler = between(
    launcher,
    'func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage)',
    'var nativeDictationBridge'
  );

  assert.match(handler, /let sourceWebView = message\.webView/);
  assert.match(handler, /if message\.name == workspaceDockHandlerName/);
  assert.match(handler, /openWorkspaceDock\(\s*modeID:[\s\S]{0,160}requestedSessionKey:/);
  assert.match(handler, /openParty\(in: sourceWebView\)/);
  assert.match(handler, /openRoundtable\(in: sourceWebView\)/);
  assert.match(handler, /handleProjectFolderAction\(action, body: body, sourceWebView: sourceWebView\)/);
  assert.match(handler, /isCompanion\(sourceWebView\)/);
  assert.doesNotMatch(handler, /openParty\(nil\)|openRoundtable\(nil\)/);

  const folderBridge = between(launcher, 'private func handleProjectFolderAction(', 'func webView(_ webView: WKWebView, didFailProvisionalNavigation');
  assert.match(folderBridge, /sourceWebView: WKWebView/);
  assert.match(folderBridge, /sendProjectFolderResult\([\s\S]{0,220}to: sourceWebView/);
  assert.match(folderBridge, /private func sendProjectFolderResult\([\s\S]{0,180}to targetWebView: WKWebView/);
  assert.match(folderBridge, /targetWebView\.evaluateJavaScript/);
});

test('a failed companion navigation retries only the dock and never reloads the primary chat', () => {
  const launcher = readLauncher();
  const failure = between(
    launcher,
    'func webView(_ webView: WKWebView, didFailProvisionalNavigation',
    'var nativeDictationBridge'
  );
  const companionStart = failure.indexOf('if isCompanion(webView)');
  const primaryStart = failure.indexOf('guard retries < 8');

  assert.notEqual(companionStart, -1, 'companion failures need their own branch');
  assert.ok(primaryStart > companionStart, 'primary retry must happen after the companion branch');
  const companionRetry = failure.slice(companionStart, primaryStart);
  assert.match(companionRetry, /companionRetries/);
  assert.match(companionRetry, /webView\.load\(URLRequest\(url: self\.chatURL\(sessionKey:/);
  assert.match(companionRetry, /self\.companionWebView === webView/);
  assert.doesNotMatch(companionRetry, /loadDashboard\(\)/);
  assert.match(companionRetry, /return/);
  assert.match(failure.slice(primaryStart), /loadDashboard\(\)/);
});

test('foreground recovery reaches both primary and companion chat views', () => {
  const launcher = readLauncher();
  const notifications = between(launcher, 'func applicationDidResignActive', 'func isCompanion');

  assert.match(notifications, /applicationDidBecomeActive[\s\S]{0,260}notifyWebView\("pinkie:app-foreground"\)/);
  assert.match(notifications, /\[self\.webView, self\.companionWebView\]\.compactMap \{ \$0 \}\.forEach/);
  assert.match(notifications, /target\.evaluateJavaScript\(script/);
});

test('a split always keeps a reachable exit, even when the sidebar is hidden', () => {
  const mode = read('ui/injections/laolao-mode-switcher.js');
  const theme = read('ui/injections/laolao-theme.css');

  // The docked half must own an exit. The primary pane's dock picker is the
  // only other one, and it lives in the sidebar — which collapses to
  // display:none in a narrow split, so relying on it alone can strand the user.
  assert.match(mode, /const DOCK_EXIT_ID = "laolao-dock-exit"/);
  assert.match(mode, /const syncDockExitButton = \(\) =>/);
  assert.match(mode, /button\.id = DOCK_EXIT_ID/);

  // It has to be built before render() bails out on a missing sidebar.
  // It is built before render() bails out on a missing identity element. The
  // identity may now come from the compact workspace header or the sidebar.
  assert.match(
    mode,
    /syncDockExitButton\(\);\s*\n\s*const identity = [\s\S]{0,200}?sidebar-brand__identity/
  );

  // The docked half is allowed to actually request the close. Refusing it here
  // is what left a narrow split with no way back.
  const closeBody = between(mode, 'const closeWorkspaceDock = () =>', 'const DOCK_EXIT_ID');
  assert.match(closeBody, /bridge\.postMessage\(\{ action: "close" \}\)/);
  assert.doesNotMatch(closeBody, /isDockedWorkspace\(\)\) return/);

  // Only the docked half shows it, so it can never appear in a single window,
  // and it hides on the attribute alone even before the node is removed.
  assert.match(theme, /\.laolao-dock-exit \{ display: none !important; \}/);
  assert.match(theme, /html\[data-laolao-workspace-dock="1"\] \.laolao-dock-exit \{/);
  assert.match(theme, /html\[data-laolao-workspace-dock="1"\] \.laolao-dock-exit:focus-visible/);
});

test('the dock entry survives a bridge that arrives after the page scripts', () => {
  const mode = read('ui/injections/laolao-mode-switcher.js');
  const desktop = read('app/windows_bridge_scripts.py');

  // WebView2 only lets the shell inject once the document reports loaded, so
  // the page scripts have always run first. Reading the handler is a plain
  // property access with no DOM trace, so nothing re-rendered when it appeared
  // and the entry stayed removed for the whole session.
  assert.match(mode, /const watchForWorkspaceDock = \(\) =>/);
  const watcher = between(
    mode,
    'const watchForWorkspaceDock = () =>',
    'window.addEventListener("load", schedulePreload'
  );
  // Two arrival signals, both event-driven: the shell's announcement, and the
  // data-pinkie-platform attribute it stamps on <html> as the bridge installs.
  // The attribute path matters because it is the only signal an already-built
  // shell gives, and it needs no repack.
  assert.match(watcher, /addEventListener\("pinkie-native-bridge-ready", onDockSettled\)/);
  // A shell that already has the bridge registers nothing at all.
  assert.match(watcher, /if \(hasWorkspaceDock\(\)\) return;/);
  // No polling: this file must not run background work (see brand-ui).
  assert.doesNotMatch(watcher, /setInterval|setTimeout/);

  // The attribute signal rides the single mode observer (one observer budget),
  // and settles exactly once before re-rendering.
  assert.equal((mode.match(/new MutationObserver\(/g) || []).length, 0,
    'the dock watch must not add a second MutationObserver');
  assert.match(mode, /"data-pinkie-platform"/);
  const settle = between(
    mode,
    'const onDockSettled = () => {',
    'const modeMountSelector'
  );
  assert.match(settle, /if \(!dockSettle \|\| !hasWorkspaceDock\(\)\) return;/);
  assert.match(settle, /dockSettle = null;/);
  assert.match(settle, /removeEventListener\("pinkie-native-bridge-ready", done\)/);
  assert.match(settle, /render\(\)/);

  // The Windows bridge announces itself after every handler exists.
  const bridge = between(desktop, 'BRIDGE_SCRIPT = r"""', 'const installDictation = () =>');
  assert.match(bridge, /handlers\.laolaoWorkspaceDock = \{ postMessage\(payload\)/);
  assert.match(bridge, /window\.dispatchEvent\(new Event\('pinkie-native-bridge-ready'\)\)/);
  assert.ok(
    bridge.indexOf('handlers.laolaoWorkspaceDock') < bridge.indexOf('pinkie-native-bridge-ready'),
    'the bridge must define the dock handler before announcing it'
  );
  // Object.assign copies only the keys present when it runs, so a single merge
  // at the top of the script published three handlers and silently dropped the
  // five registered after it -- the dock, window controls, motion, dictation and
  // live voice. That is the actual reason the split entry was missing on
  // Windows while the same page worked on macOS.
  const merges = bridge.match(/window\.webkit\.messageHandlers = Object\.assign/g) || [];
  assert.ok(merges.length >= 2, 'the bridge must merge its handlers again after registering them all');
  const lastMerge = bridge.lastIndexOf('window.webkit.messageHandlers = Object.assign');
  for (const name of ['laolaoWindowControl', 'pinkieMotion', 'laolaoWorkspaceDock',
                      'laolaoNativeDictation', 'laolaoLiveVoice']) {
    const at = bridge.indexOf('handlers.' + name + ' =');
    assert.ok(at !== -1, name + ' must be registered');
    assert.ok(at < lastMerge, name + ' must be registered before the final merge publishes it');
  }
  // And the announcement must come after that final merge, not before it.
  assert.ok(
    lastMerge < bridge.indexOf("pinkie-native-bridge-ready"),
    'the bridge must publish every handler before announcing itself'
  );
});

test('the dock is reachable through either native transport', () => {
  const mode = read('ui/injections/laolao-mode-switcher.js');

  // macOS registers a WKScriptMessageHandler; Windows mirrors those names onto
  // window.webkit. Older Windows bridges merged only the handlers declared
  // first and dropped the dock one, so the entry vanished even though
  // pywebview's api object could open a dock the whole time. Accept both.
  assert.match(mode, /const dockBridge = \(\) => \{/);
  const adapter = between(mode, 'const dockBridge = () => {', 'const hasWorkspaceDock = () => Boolean(dockBridge());');
  assert.match(adapter, /window\.webkit\?\.messageHandlers\?\.laolaoWorkspaceDock/);
  assert.match(adapter, /window\.pywebview\?\.api/);
  assert.match(adapter, /typeof api\.open_workspace_dock === "function"/);
  // The adapter must present the same postMessage shape so callers stay simple.
  assert.match(adapter, /postMessage\(payload\)/);
  assert.match(adapter, /api\.close_workspace_dock\?\.\(\)/);
  assert.match(adapter, /api\.open_workspace_dock\(\{/);
  assert.match(mode, /const hasWorkspaceDock = \(\) => Boolean\(dockBridge\(\)\)/);

  // Every caller goes through the adapter, so no path can bypass the fallback.
  const openBody = between(mode, 'const openWorkspaceDock = async (mode) => {', '// Either half may ask');
  assert.match(openBody, /const bridge = dockBridge\(\);/);
  const closeBody = between(mode, 'const closeWorkspaceDock = () => {', 'const DOCK_EXIT_ID');
  assert.match(closeBody, /const bridge = dockBridge\(\);/);
});
