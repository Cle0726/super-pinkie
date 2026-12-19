import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {setTimeout as delay} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';
import {requestAppBrowser} from '../services/mode-architecture/app-browser.mjs';

const file = fileURLToPath(import.meta.url);
const source = path.resolve(path.dirname(file), '../desktop/macos/pinkie/Sources');

// Launch the actual WebKit delegate without running LauncherMain or starting any
// App services. Only the Node child gets this host's private socket and token.
const host = `
import AppKit
import WebKit
@main struct BrowserFixture {
    @MainActor static func main() throws {
        let app = NSApplication.shared
        app.setActivationPolicy(.prohibited)
        let delegate = AppDelegate()
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        let view = WKWebView(frame: NSRect(x: 0, y: 0, width: 600, height: 480), configuration: config)
        view.navigationDelegate = delegate
        delegate.browserWebView = view
        delegate.configureBrowserControl()
        delegate.browserControl.openWorkspace = { _ in view }
        delegate.browserControl.isOpen = { true }
        let child = Process()
        child.executableURL = URL(fileURLWithPath: CommandLine.arguments[1])
        child.arguments = [CommandLine.arguments[2], "--browser-client"]
        child.environment = ["HOME": NSHomeDirectory(),
                             "PINKIE_APP_BROWSER_ENDPOINT": BrowserControlEndpoint.environmentValue()!]
        child.terminationHandler = { task in
            DispatchQueue.main.async {
                delegate.browserEndpoint.stop()
                exit(task.terminationStatus)
            }
        }
        try child.run()
        BrowserControlEndpoint.authorizeGateway(child.processIdentifier)
        app.run()
    }
}
`;

async function runClient() {
  const server = http.createServer((req, res) => {
    res.setHeader('Content-Type', 'text/html');
    res.end('<title>Recovered</title><p>Loaded</p>');
  });
  const listen = port => new Promise(resolve => server.listen(port, '127.0.0.1', resolve));
  await listen(0);
  const {port} = server.address();
  const url = `http://127.0.0.1:${port}/retry?q=1`;
  await new Promise(resolve => server.close(resolve));
  const failed = await requestAppBrowser('open', {url});
  assert.equal(failed.ok, false);
  assert.match(failed.reason, /页面没有加载成功/);
  // Wait for the local error HTML to finish before pressing reload.
  let snapshot;
  for (let i = 0; i < 100; ++i) {
    snapshot = await requestAppBrowser('snapshot');
    if (snapshot.result?.title === '页面没有加载成功' && snapshot.result.readyState === 'complete') break;
    await delay(50);
  }
  assert.equal(snapshot.result?.title, '页面没有加载成功', JSON.stringify(snapshot));
  const status = (await requestAppBrowser('status')).result;
  assert.equal(status.loadFailed, true, JSON.stringify(status));
  assert.equal(status.url, url);
  await listen(port);
  try {
    const retry = await requestAppBrowser('reload', {waitUntil: 'load'});
    assert.equal(retry.ok, true, retry.reason);
    assert.equal(retry.result.url, url);
    assert.equal(retry.result.observation?.title, 'Recovered', JSON.stringify(retry.result));
    assert.equal(retry.result.loadFailed, false);
  } finally {
    server.close();
    // WebKit can leave a speculative, unused TCP connection open.
    server.closeAllConnections();
  }
}

if (process.argv[2] === '--browser-client') {
  await runClient();
} else {
  test('a missing endpoint reports the gateway connection problem', () => {
    assert.throws(() => requestAppBrowser('status', {}, {environment: {}}), /网关没有收到/);
    const environment = {PINKIE_APP_BROWSER_ENDPOINT: path.join(os.tmpdir(), 'missing-browser', 'control.sock')};
    assert.throws(() => requestAppBrowser('status', {}, {environment}), /连接已失效/);
  });

  test('macOS app_browser reconnects to the original URL after a real navigation failure',
    {skip: process.platform !== 'darwin'}, t => {
      const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pinkie-wk-recovery-'));
      t.after(() => fs.rmSync(tmp, {recursive: true, force: true}));
      const launcher = path.join(tmp, 'Launcher.swift');
      const driver = path.join(tmp, 'Fixture.swift');
      const exe = path.join(tmp, 'fixture');
      fs.writeFileSync(launcher, fs.readFileSync(path.join(source, 'Launcher.swift'), 'utf8').replace('@main', ''));
      fs.writeFileSync(driver, host);
      const sources = fs.readdirSync(source).filter(f => f.endsWith('.swift') && f !== 'Launcher.swift');
      const build = spawnSync('xcrun', ['swiftc', '-parse-as-library', ...sources.map(f => path.join(source, f)),
        launcher, driver, '-o', exe], {encoding: 'utf8', timeout: 120000});
      assert.equal(build.status, 0, build.error?.message || build.stderr);
      const run = spawnSync(exe, [process.execPath, file], {encoding: 'utf8', timeout: 45000,
        env: {...process.env, HOME: tmp, CFFIXED_USER_HOME: tmp}});
      assert.equal(run.status, 0, run.error?.message || run.stderr + run.stdout);
    });
}
