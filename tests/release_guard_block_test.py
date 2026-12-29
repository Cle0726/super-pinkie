"""正式 exe 里编进的校验器指纹：校验器被删或被换就留下「不给用」的提示，不再运行它。"""
import hashlib
import json
from pathlib import Path
import tempfile
import types
import unittest
from unittest import mock

from app import super_pinkie


class ReleaseGuardBlockTest(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory(prefix="pinkie-release-guard-")
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.guard = self.root / "bundle/installer/guard/guard.mjs"
        self.guard.parent.mkdir(parents=True)
        self.guard.write_text("official", encoding="utf-8")
        release = types.SimpleNamespace(GUARD_SHA256=hashlib.sha256(b"official").hexdigest())
        self.run_guard = mock.Mock(return_value=mock.Mock(stdout='{"guard": true}'))
        for name, value in {
            "compiled_release": lambda: release,
            "resource_path": lambda *parts: self.root.joinpath("bundle", *parts),
            "windows_state_root": lambda: self.root / "state",
            "prompts_dir": lambda: self.root / "prompts",
            "node_command": lambda *args: list(map(str, args)),
            "hidden_process_kwargs": dict,
        }.items():
            patch = mock.patch.object(super_pinkie, name, value)
            patch.start()
            self.addCleanup(patch.stop)
        patch = mock.patch.object(super_pinkie.subprocess, "run", self.run_guard)
        patch.start()
        self.addCleanup(patch.stop)
        self.alert = self.root / "state/guard/pending-alert.json"

    def test_official_guard_runs_and_is_told_this_is_a_release(self):
        self.assertEqual(super_pinkie.run_settings_guard(lambda _: None), {"guard": True})
        self.assertIn("--expect-release", self.run_guard.call_args[0][0])
        self.assertFalse(self.alert.exists())

    def test_replaced_or_deleted_guard_is_never_run(self):
        for change in (lambda: self.guard.write_text("process.exit(0)", encoding="utf-8"), self.guard.unlink):
            change()
            self.assertTrue(super_pinkie.run_settings_guard(lambda _: None)["blocked"])
            self.run_guard.assert_not_called()
            self.assertIs(json.loads(self.alert.read_text(encoding="utf-8"))["blocked"], True)
            self.alert.unlink()


if __name__ == "__main__":
    unittest.main()
