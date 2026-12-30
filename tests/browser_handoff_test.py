"""Exercise Windows tab ownership and the host reply without a real user profile."""
import json
import sys
import tempfile
import time
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "app"))
from inapp_browser_desk import BrowserDesk, Task, shared_input_build


class BrowserHandoff(unittest.TestCase):
    def test_only_dev_bundle_shares_input(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            self.assertFalse(shared_input_build(root))
            for name, guard, expected in (("release", False, False), ("dev", True, False),
                                          ("cle", False, True), ("dev", False, True)):
                (root / "build-info.json").write_text(json.dumps(dict(channel=name, guard=guard)))
                self.assertEqual(shared_input_build(root), expected)
            with patch("release_guard.compiled_release", return_value=True):
                self.assertFalse(shared_input_build(root))
            (root / "guard-manifest.sig").touch()
            self.assertFalse(shared_input_build(root))

    def test_reload_during_and_after_manual_input(self):
        for shared in (False, True):
            desk = BrowserDesk(SimpleNamespace(_on_ui=lambda fn: fn()), None)
            task = Task("owner", "webview2", shared)
            tab = SimpleNamespace(id="page", title="", loading=False, url="https://example.test/", desk=task)
            desk.tabs[tab.id] = tab
            desk.active[task.owner] = tab.id
            calls = []
            desk.native = lambda _, fields, deadline: calls.append(fields["action"]) or {}

            def run(action):
                return desk.handle(dict(action=action, deskOwner="owner", id="test",
                                        sharedInput=not shared, manual=False), time.monotonic()+4)

            desk.set_manual(tab, True)
            self.assertEqual(run("status")["result"]["manual"], not shared)
            self.assertEqual(run("reload")["ok"], shared)
            self.assertEqual(calls, ["reload"] if shared else [])
            desk.set_manual(tab, False, closing=True)
            self.assertEqual(run("reload")["ok"], shared)
            desk.pause(tab, True)
            if shared:
                desk.set_manual(tab, True)
                desk.set_manual(tab, False, closing=True)
            result = run("reload")
            self.assertFalse(result["ok"])
            self.assertEqual(result["result"], dict(tabId="page", manual=False, paused=True))
            self.assertNotIn("接管", result["reason"])
            desk.pause(tab, False)
            self.assertTrue(run("reload")["ok"])
