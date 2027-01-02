"""C1 browser skin contract. No accounts, desktop or WebView2 needed."""
import json
from pathlib import Path
import struct
import sys
from types import SimpleNamespace
import unittest
from unittest.mock import Mock

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "app"))
import inapp_browser_art as art
from inapp_browser_desk import Task
from inapp_browser_host import POINTER_JS
from inapp_browser_panel import DeskPanel, TOOLBAR


class BrowserArt(unittest.TestCase):
    def test_taskbar_sizes_and_shared_images(self):
        icon = (art.ASSETS / "PinkieBrowser.ico").read_bytes()
        reserved, kind, count = struct.unpack_from("<HHH", icon)
        self.assertEqual((reserved, kind), (0, 1))
        sizes = set()
        for i in range(count):
            w, h, _, _, planes, depth, length, offset = struct.unpack_from("<4B2H2I", icon, 6 + 16*i)
            self.assertEqual((w, planes, depth), (h, 1, 32))
            self.assertGreater(length, 40)
            self.assertLessEqual(offset + length, len(icon))
            sizes.add(w or 256)
            if not w:
                self.assertEqual(icon[offset:offset+length], (art.ASSETS / "logo.png").read_bytes())
        self.assertTrue({16, 20, 24, 32, 40, 48, 64, 96, 128, 256} <= sizes)
        self.assertTrue(art.BADGE and art.POINTER and art.LOGO)
        self.assertIn(art.POINTER, POINTER_JS)
        self.assertIn(art.BADGE, TOOLBAR)
        self.assertNotIn("<!--badge-->", TOOLBAR)
        self.assertLess(len(TOOLBAR.encode("utf-16-le")), 2*1024*1024)
        self.assertIn(art.LOGO, TOOLBAR)
        self.assertEqual(TOOLBAR.count("data:image/webp;base64,"), 2)
        self.assertIn("rgba(255,252,254,.62)", art.SKY_STYLE)
        self.assertIn("rgba(24,20,42,.56)", art.SKY_STYLE)
        self.assertNotIn("#ff75b0", art.SKY_STYLE)
        self.assertIn("#d38ba8", art.SKY_STYLE)
        self.assertIn("opacity:.62", art.SKY_STYLE)
        self.assertIn("saturate(.52)", art.SKY_STYLE)
        self.assertIn('id="lookup"', TOOLBAR)
        self.assertNotIn("碧琪", TOOLBAR)
        self.assertNotIn("Pinkie Browser", TOOLBAR)
        self.assertIn("Pinkie 的网页", TOOLBAR)
        self.assertIn("搜索或输入网址", TOOLBAR)
        self.assertIn("Pinkie", POINTER_JS)

    def test_absent_optional_file_is_not_a_broken_url(self):
        self.assertEqual(art.image("missing.png"), "")
        self.assertEqual(art.wallpaper("missing.webp"), "none")


class PanelActions(unittest.TestCase):
    def setUp(self):
        self.panel = panel = DeskPanel.__new__(DeskPanel)
        panel.overlay, panel.overlay_tab, panel.selected = "", None, ""
        panel.folded = panel.wide = panel.nodes_open = False
        panel.pinned = True
        panel.bar, panel.post, panel.refresh, panel.clear_image = Mock(), Mock(), Mock(), Mock()
        panel.desk = Mock(tabs={})

    def send(self, action, source="about:blank", **payload):
        args = SimpleNamespace(Source=source, WebMessageAsJson=json.dumps(dict(action=action, **payload)))
        self.panel.message(None, args)

    def tab(self, key):
        tab = SimpleNamespace(id=key, title="网页", desk=Task("local-user", "webview2"))
        self.panel.desk.tabs[key] = tab
        return tab

    def test_search_only_from_trusted_home_or_explicit_address_view(self):
        panel = self.panel
        self.send("openAddress", source="https://example.org/", value="example.org")
        self.send("openAddress", value="  ")
        panel.desk.open_personal.assert_not_called()
        self.send("openAddress", value="  sky blue ")
        panel.desk.open_personal.assert_called_once_with("https://www.google.com/search?q=sky+blue")
        panel.desk.open_personal.reset_mock()
        self.tab("a")
        panel.selected = "a"
        self.send("openAddress", value="example.org")
        panel.desk.open_personal.assert_not_called()
        self.send("more")
        self.send("choice", op="address")
        panel.desk.open_personal.side_effect = ValueError("无效网址")
        self.send("openAddress", value="file:///invalid")
        self.assertEqual(panel.overlay, "address")
        panel.post.assert_called_with({"type": "error", "text": "无效网址"})
        panel.desk.open_personal.side_effect = None
        self.send("openAddress", value="example.org")
        panel.desk.open_personal.assert_called_with("https://example.org")
        self.assertEqual(panel.overlay, "")

    def test_menu_selection_manual_control_and_stale_close(self):
        a, b = self.tab("a"), self.tab("b")
        panel = self.panel
        panel.selected = "a"
        self.send("pick")
        self.send("choice", op="pick", id=b.id)
        self.assertEqual(panel.selected, b.id)
        self.send("more")
        panel.selected = a.id
        self.send("choice", op="stop")
        panel.desk.remove.assert_not_called()
        self.send("dismiss")
        a.desk.manual = True
        self.send("pick")
        self.assertEqual(panel.overlay, "")
        self.send("more")
        self.send("choice", op="address")
        self.assertEqual(panel.overlay, "")
        self.send("more")
        self.send("choice", op="history")
        self.assertEqual(panel.overlay, "history")
        self.send("choice", op="stop")
        panel.desk.remove.assert_not_called()
