"""Windows has one browser surface: the trusted floating desk panel."""
import inspect
import re
import sys
import tempfile
import unittest
from html.parser import HTMLParser
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock

APP = Path(__file__).resolve().parents[1] / "app"
sys.path.insert(0, str(APP))
from inapp_browser import BrowserManager, VpnService  # noqa: E402
from inapp_browser_host import BrowserApp  # noqa: E402
from inapp_browser_panel import DeskPanel, TOOLBAR  # noqa: E402

SCRIPT = re.search(r"<script>(.*?)</script>", TOOLBAR, re.S).group(1)

VOID_TAGS = {"meta", "input", "br", "img", "link", "hr"}


def js_function(name):
    """按花括号配对取出工具栏脚本里某个具名函数的函数体。"""
    head = SCRIPT.index("function " + name + "(")
    pos = SCRIPT.index("{", head)
    depth = 0
    for index in range(pos, len(SCRIPT)):
        depth += {"{": 1, "}": -1}.get(SCRIPT[index], 0)
        if depth == 0:
            return SCRIPT[pos:index + 1]
    raise AssertionError("函数体没有闭合：" + name)


class Markup(HTMLParser):
    """收集 id 并检查非空元素的开闭配对（script/style 内容按 CDATA 处理）。"""

    def __init__(self):
        super().__init__()
        self.ids, self.stack, self.errors = [], [], []

    def _collect(self, attrs):
        self.ids.extend(value for key, value in attrs if key == "id")

    def handle_starttag(self, tag, attrs):
        self._collect(attrs)
        if tag not in VOID_TAGS:
            self.stack.append(tag)

    def handle_startendtag(self, tag, attrs):
        self._collect(attrs)

    def handle_endtag(self, tag):
        if not self.stack or self.stack[-1] != tag:
            self.errors.append(f"多余或错位的 </{tag}>，栈顶为 {self.stack[-1:]}")
            return
        self.stack.pop()


def parse(html):
    parser = Markup()
    parser.feed(html)
    parser.close()
    return parser


class PanelContract(unittest.TestCase):
    def test_only_panel_markup_is_shipped(self):
        self.assertFalse((APP / "inapp_browser_pages.py").exists())
        for old in ("_ensure_legacy_tabs", "_chrome_message", "_window_action", "_restore_bounds", "_show"):
            self.assertFalse(hasattr(BrowserApp, old), old)
        self.assertNotIn("WinForms.Form(", inspect.getsource(BrowserApp))
        self.assertNotIn("NavigateToString", inspect.getsource(BrowserApp))
        self.assertIn("core.NavigateToString(TOOLBAR)", inspect.getsource(DeskPanel))

    def test_importable_without_webview(self):
        from app import inapp_browser_panel
        self.assertEqual(TOOLBAR, inapp_browser_panel.TOOLBAR)

    def test_markup_is_balanced_and_ids_are_unique(self):
        parser = parse(TOOLBAR)
        self.assertEqual(parser.errors, [])
        self.assertEqual(parser.stack, [])
        self.assertEqual(len(parser.ids), len(set(parser.ids)))
        self.assertTrue(TOOLBAR.lower().startswith('<!doctype html><html lang="zh-cn"><meta charset="utf-8">'))
        self.assertIn('<meta name="color-scheme" content="light dark">', TOOLBAR)
        self.assertIn("prefers-color-scheme:dark", TOOLBAR)
        self.assertNotIn('id="tabs"', TOOLBAR)
        self.assertNotIn('id="addr"', TOOLBAR)
        self.assertEqual(TOOLBAR.count('id="sheet"'), 1)

    def test_script_lookups_refer_to_existing_elements(self):
        wanted = set(re.findall(r"btn\('([\w-]+)'\)", SCRIPT))
        self.assertGreater(len(wanted), 20)
        self.assertEqual(wanted - set(parse(TOOLBAR).ids), set())

    def test_panel_actions_have_a_receiver(self):
        actions = set(re.findall(r"(?:send\(|action:)'(\w+)'", SCRIPT))
        main = TOOLBAR.split("<main>")[1].split("</main>")[0]
        actions.update(re.findall(r'<button id="(\w+)"', main))
        self.assertTrue({"openAddress", "pick", "network", "nodeOp", "take", "fold", "hide"} <= actions)
        handler = inspect.getsource(DeskPanel.message)
        for action in actions:
            self.assertIn('"' + action + '"', handler)

    def test_host_messages_have_a_receiver(self):
        kinds = set(re.findall(r'"type": "(\w+)"', inspect.getsource(DeskPanel)))
        self.assertTrue({"network", "error", "tools", "focusQuery"} <= kinds)
        self.assertEqual(kinds - set(re.findall(r"s.type==='(\w+)'", SCRIPT)), set())

    def test_node_operations_have_both_panel_and_manager_handlers(self):
        sent = set(re.findall(r"\brun\('(\w+)'", SCRIPT))
        self.assertEqual(sent, {"add", "refresh", "remove", "select", "test", "enable", "auto"})
        panel = inspect.getsource(DeskPanel.node_operation)
        manager = inspect.getsource(VpnService.handle)
        for op in sent:
            self.assertIn('"' + op + '":', panel)
            self.assertIn('"' + op + '":', manager)

    def test_node_display_uses_manager_fields_not_raw_credentials(self):
        keys = set(re.findall(r'"(\w+)":', inspect.getsource(VpnService.state)))
        self.assertEqual(set(re.findall(r"\bvpn\.(\w+)", SCRIPT)) - keys, set())
        for name in ("password", "uuid", "secret", "token"):
            self.assertNotIn(name, SCRIPT.lower())
        self.assertIn('type="password"', TOOLBAR)

    def test_untrusted_titles_history_and_nodes_use_text_nodes(self):
        for name in ("showTools", "renderNodes", "row"):
            body = js_function(name)
            self.assertIn("textContent", body)
            self.assertNotIn("innerHTML", body)
        self.assertIn("btn('record').textContent", SCRIPT)
        self.assertNotIn("confirm(", SCRIPT)


class OneBrowserRegression(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.manager = BrowserManager(Path(self.tmp.name))
        self.manager.ensure_host = Mock(side_effect=AssertionError("unexpected launch"))

    def test_an_unscoped_command_cannot_start_a_second_browser(self):
        for action in ("show", "open", "show_file", "window", "tab", "chrome_eval", "eval", "snapshot"):
            with self.subTest(action=action):
                result = self.manager.request({"action": action, "url": "https://example.org"})
                self.assertFalse(result["ok"])
        self.manager.ensure_host.assert_not_called()

    def test_only_desktop_actions_show_the_panel(self):
        self.manager.request = Mock()
        self.manager.open_url("https://example.org")
        self.manager.request.assert_called_once_with({"action": "deskShow", "url": "https://example.org"})

    def test_proxy_restart_never_restores_a_second_window_from_old_state(self):
        manager = self.manager
        manager.host_process = Mock()
        manager.host_process.poll.return_value = None
        manager.host_ready = Mock()
        manager.request = Mock(return_value={"ok": True, "result": {"open": True, "tabs": 3, "deskOpen": False}})
        manager._spawn_host = Mock()
        manager.restart_host(12345)
        manager._spawn_host.assert_called_once_with(12345)
        self.assertEqual([c.args[0]["action"] for c in manager.request.call_args_list], ["status"])

    def test_host_rejects_removed_commands_even_if_sent_directly(self):
        host = BrowserApp.__new__(BrowserApp)
        host.channel, host.desk = Mock(), Mock()
        for action in ("show", "window", "open", "chrome_eval", "tab", "read"):
            host._handle({"id": "test", "action": action})
            self.assertFalse(host.channel.send.call_args.args[0]["ok"])
        host.desk.handle.assert_not_called()

    def test_status_only_reports_desk_visibility_not_user_pages(self):
        host = BrowserApp.__new__(BrowserApp)
        host.channel, host.desk = Mock(), Mock()
        host.args = SimpleNamespace(proxy_port=0)
        host._on_ui = lambda fn: fn()
        for visible in (False, True):
            host.desk.panel.form.Visible = visible
            host._handle({"action": "status"})
            state = host.channel.send.call_args.args[0]["result"]
            self.assertEqual(visible, state["deskOpen"])
            self.assertFalse(state["open"])
            self.assertEqual((state["tabs"], state["url"], state["title"]), (0, "", ""))


if __name__ == "__main__":
    unittest.main()
