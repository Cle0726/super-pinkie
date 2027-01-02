import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = name => readFileSync(new URL(`../desktop/macos/pinkie/Sources/${name}.swift`, import.meta.url), 'utf8');
const launcher = read('Launcher');
const bridge = read('LauncherWebBridge');
const board = bridge.slice(bridge.indexOf('final class WhiteboardWindow:'));

test('only a trusted chat main frame can create one independent whiteboard per opener', () => {
  assert.match(launcher, /data-pinkie-whiteboard-window/);
  const create = bridge.slice(bridge.indexOf('createWebViewWith'), bridge.indexOf('requestMediaCapturePermissionFor'));
  for (const check of ['WhiteboardWindow.matches(navigationAction.request.url)', 'navigationAction.targetFrame == nil',
    'webView === self.webView || webView === companionWebView', 'trustedFrame(source)',
    'origin.protocol == Gateway.url.scheme', 'origin.host == Gateway.url.host', 'origin.port == Gateway.url.port',
    'if let existing = whiteboardWindows[id]']) {
    assert.ok(create.indexOf(check) >= 0 && create.indexOf(check) < create.indexOf('let board = WhiteboardWindow('), check);
  }
  assert.match(create, /return board.canvas[\s\S]*openBrowserWorkspace\(url: url\)/);
  assert.match(board, /"about:blank#pinkie-whiteboard"/);
  assert.match(board, /"about:blank%23pinkie-whiteboard"/);
  assert.match(board, /configuration.userContentController = WKUserContentController\(\)/);
  assert.match(board, /Self.matches\(action.request.url\) \? .allow : .cancel/);
  assert.doesNotMatch(board, /makeChatWebView|loadDashboard|addChildWindow|\.load\(URLRequest/);
});

test('red close, dock, navigation and companion teardown release the whiteboard', () => {
  assert.match(board, /\.closable, .miniaturizable, .resizable/);
  assert.match(board, /windowShouldClose[\s\S]*pinkie:whiteboard-close[\s\S]*window.close\(\)/);
  assert.match(board, /webViewDidClose[^\n]*window.close\(\)/);
  assert.match(board, /windowWillClose[\s\S]*window.contentView = nil\s+onClose\(\)/);
  assert.match(bridge, /whiteboardWindows.removeValue\(forKey: id\)/);
  assert.match(bridge, /didStartProvisionalNavigation[^\n]*\n\s*whiteboardWindows\[ObjectIdentifier\(webView\)\]\?\.window.close/);
  assert.match(launcher, /windowWillClose[\s\S]*whiteboardWindows.values/);
  assert.match(read('LauncherWorkspace'), /whiteboardWindows\[ObjectIdentifier\(companionWebView\)\]\?\.window.close/);
});
