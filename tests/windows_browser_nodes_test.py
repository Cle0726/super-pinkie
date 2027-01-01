"""Floating toolbar node import: no real credentials, subscription servers or system changes."""
import json
import os
from pathlib import Path
import sys
import tempfile
import threading
import time
import unittest
from unittest.mock import Mock, patch
from types import SimpleNamespace

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "app"))
import inapp_browser as browser
from inapp_browser_panel import DeskPanel


class NodePanel(unittest.TestCase):
    def test_page_or_closed_sheet_cannot_change_settings(self):
        panel = DeskPanel.__new__(DeskPanel)
        panel.nodes_open = False
        panel.node_operation = Mock()
        panel.current = Mock(return_value=None)
        message = json.dumps({"action": "nodeOp", "op": "enable", "payload": {"on": True}})
        for origin, opened in [("https://example.invalid/", True), ("about:blank", False)]:
            panel.nodes_open = opened
            panel.message(None, SimpleNamespace(Source=origin, WebMessageAsJson=message))
        panel.node_operation.assert_not_called()

    def test_switch_cannot_interrupt_an_agent_task(self):
        panel = DeskPanel.__new__(DeskPanel)
        panel.node_pending = False
        panel.sync_nodes = Mock()
        host = Mock(vpn_state={"enabled": False})
        panel.desk = SimpleNamespace(host=host, tabs={"t": SimpleNamespace(desk=SimpleNamespace(busy=False, owner="session"))})
        panel.node_operation({"op": "enable", "payload": {"on": True}})
        host.upcall.assert_not_called()
        self.assertFalse(panel.sync_nodes.call_args.args[1]["ok"])

    def test_node_restart_restores_the_floating_panel_not_the_old_browser(self):
        with tempfile.TemporaryDirectory() as tmp:
            manager = browser.BrowserManager(Path(tmp))
            manager.host_process = Mock()
            manager.host_process.poll.return_value = None
            manager.host_ready = Mock()
            manager.request = Mock(return_value={"ok": True, "result": {"deskOpen": True, "tabs": 0, "open": False}})
            manager._spawn_host = Mock()
            manager.restart_host(12345)
            manager._spawn_host.assert_called_once_with(12345)
            manager.request.assert_called_with({"action": "deskShow"}, launch=False)

    @unittest.skipUnless(os.name == "nt" and os.getenv("PINKIE_TEST_WIN_DESK"), "requires WebView2 desktop")
    def test_hidden_webview_import_and_reopen(self):
        def host_command(args):
            return [sys.executable, str(Path(__file__).resolve()), "--node-host", *args]

        with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp, patch.dict(os.environ, {
            "USERPROFILE": tmp, "HOME": tmp, "OPENCLAW_STATE_DIR": tmp, "PINKIE_STATE_ROOT": tmp,
        }), patch.object(browser, "host_command", host_command):
            manager = browser.BrowserManager(Path(tmp))
            manager.vpn.fetch = Mock(side_effect=AssertionError("no network"))
            result = manager.folder / "node-check.json"
            try:
                manager.start()
                opened = manager.open_url()
                self.assertTrue(opened.get("ok"), opened.get("reason"))
                original = manager.host_process
                until = time.monotonic()+30
                while not result.exists() and time.monotonic() < until and original.poll() is None:
                    time.sleep(.1)
                if not result.exists():
                    self.fail((manager.folder / "host.log").read_text(errors="replace")[-600:])
                report = json.loads(result.read_text(encoding="utf-8"))
                self.assertEqual(report, {"ok": True})
                state = manager.vpn.state()
                self.assertEqual(len(state["nodes"]), 1)
                self.assertFalse(state["enabled"])
                self.assertNotIn("fixture-secret", json.dumps(state))
                manager.vpn.fetch.assert_not_called()
                self.assertIs(manager.host_process, original)
                self.assertEqual(manager.request({"action": "status"})["result"]["tabs"], 0)
                self.assertEqual(len(browser.VpnStore(manager.folder).subscriptions), 1)
            finally:
                manager.shutdown()


def hidden_show(panel):
    """Exercise the production panel, host IPC and subscription parser without foreground input."""
    host = panel.desk.host
    panel.sizes["preview"] = 374
    panel.refresh()
    _ = panel.bar.Handle
    panel.bar.EnsureCoreWebView2Async(None)

    def check():
        def script(code):
            task = host._on_ui(lambda: panel.bar.CoreWebView2.ExecuteScriptAsync(code))
            return json.loads(host._await(task, 4))

        def wait(predicate, label):
            until = time.monotonic()+7
            while time.monotonic() < until:
                if predicate():
                    return
                time.sleep(.06)
            raise AssertionError(label)

        try:
            wait(lambda: panel.ready, "toolbar not ready")
            # One browser UI: the host only has a non-window message dispatcher.
            import ctypes
            import inapp_browser_art as art
            app_id = ctypes.c_wchar_p()
            shell = ctypes.windll.shell32
            assert shell.GetCurrentProcessExplicitAppUserModelID(ctypes.byref(app_id)) == 0
            try:
                assert app_id.value == art.APP_ID
            finally:
                ctypes.windll.ole32.CoTaskMemFree(app_id)
            assert not hasattr(host, "form") and not hasattr(host, "chrome")
            assert host._on_ui(lambda: not isinstance(host.dispatcher, host.WinForms.Form))
            assert host._on_ui(lambda: panel.form.ShowIcon and panel.form.Icon.Width == 48), "missing C1 icon"
            assert host._on_ui(lambda: panel.form.Text == "Pinkie 浏览器")
            assert script("document.querySelector('h1').textContent") == "Pinkie 浏览器"
            assert script("btn('pick').querySelector('span').textContent") == "Pinkie 的网页"
            wait(lambda: script("!btn('welcome').hidden && document.querySelector('.brand').naturalWidth===256"),
                 "C1 home image missing")
            assert script("getComputedStyle(btn('welcome')).backgroundImage.startsWith('url(')")
            script("btn('more').click()")
            wait(lambda: script("!btn('tools').hidden"), "menu missing")
            script("btn('choices').querySelector('[title=打开网址]').click()")
            wait(lambda: script("!btn('backToPage').hidden"), "address view missing")
            script("btn('query').value='file:///invalid';btn('lookup').requestSubmit()")
            wait(lambda: script("btn('feedback').textContent.length>0"), "invalid address was not handled inline")
            script("btn('backToPage').click()")
            wait(lambda: script("btn('backToPage').hidden"), "return failed")
            assert script("document.body.scrollWidth<=innerWidth && btn('network').offsetWidth>0"), "button clipped"
            script("btn('network').click()")
            wait(lambda: script("!btn('sheet').hidden && btn('source').offsetWidth>50"), "import field hidden")
            script("btn('source').value='trojan://fixture-secret@example.invalid:443#Offline';btn('add').click()")
            wait(lambda: script("btn('nodes').textContent.includes('Offline') && !btn('source').value"), "import failed")
            assert script("!btn('sheet').textContent.includes('fixture-secret') && btn('sheet').scrollWidth<=innerWidth")
            script("btn('subscriptions').querySelector('button:last-child').click()")
            wait(lambda: script("!btn('question').hidden"), "inline confirmation missing")
            script("btn('cancel').click()")
            assert script("btn('question').hidden && btn('nodes').textContent.includes('Offline')")
            script("btn('done').click()")
            wait(lambda: script("btn('sheet').hidden"), "done failed")
            script("btn('network').click()")
            wait(lambda: script("!btn('sheet').hidden && btn('nodes').textContent.includes('Offline')"), "reopen failed")
            report = {"ok": True}
        except Exception as error:
            report = {"ok": False, "error": str(error)}
        out = host.state_dir / "node-check.json"
        out.with_suffix(".tmp").write_text(json.dumps(report), encoding="utf-8")
        out.with_suffix(".tmp").replace(out)
    threading.Thread(target=check, daemon=True).start()


if __name__ == "__main__":
    if "--node-host" in sys.argv:
        import inapp_browser_host
        DeskPanel.show = hidden_show
        inapp_browser_host.run(sys.argv[2:])
    else:
        unittest.main()
