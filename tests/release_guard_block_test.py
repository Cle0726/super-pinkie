"""正式 exe 的设定校验：校验器被删、被换、跑不成或说「不给用」，都不能照常启动。"""
import hashlib
import subprocess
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
        self.release = types.SimpleNamespace(GUARD_SHA256=hashlib.sha256(b"official").hexdigest())
        self.run_guard = mock.Mock(return_value=mock.Mock(stdout='{"guard": true}'))
        for name, value in {
            "compiled_release": lambda: self.release,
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

    def blocked(self):
        with self.assertRaises(super_pinkie.GuardBlocked) as caught:
            super_pinkie.run_settings_guard(lambda _: None)
        self.assertIs(caught.exception.payload["blocked"], True)
        return caught.exception.payload

    def test_official_guard_runs_and_is_told_this_is_a_release(self):
        self.assertEqual(super_pinkie.run_settings_guard(lambda _: None), {"guard": True})
        self.assertIn("--expect-release", self.run_guard.call_args[0][0])

    def test_replaced_or_deleted_guard_is_never_run(self):
        for change in (lambda: self.guard.write_text("process.exit(0)", encoding="utf-8"), self.guard.unlink):
            change()
            self.assertNotIn("incomplete", self.blocked())
            self.run_guard.assert_not_called()

    def test_guard_that_hangs_crashes_or_prints_nothing_does_not_let_the_app_start(self):
        for broken in (subprocess.TimeoutExpired("node", 60), OSError("blocked"), None):
            self.run_guard.reset_mock(side_effect=True)
            self.run_guard.return_value = mock.Mock(stdout="")
            self.run_guard.side_effect = broken
            self.assertIs(self.blocked()["incomplete"], True)
            self.assertEqual(self.run_guard.call_count, 2)

    def test_slow_first_try_gets_a_longer_second_one(self):
        self.run_guard.side_effect = [subprocess.TimeoutExpired("node", 60), mock.Mock(stdout='{"guard": true}')]
        self.assertEqual(super_pinkie.run_settings_guard(lambda _: None), {"guard": True})
        self.assertGreater(self.run_guard.call_args[1]["timeout"], 60)

    def test_block_does_not_depend_on_the_alert_file(self):
        self.run_guard.return_value.stdout = '{"guard": true, "nonOfficial": true, "blocked": true}'
        self.assertNotIn("incomplete", self.blocked())

    def test_builds_without_the_compiled_mark_still_open(self):
        self.release = None
        self.run_guard.side_effect = OSError("broken")
        with mock.patch.object(super_pinkie, "bundled_settings_guard_enabled", lambda: True):
            self.assertIsNone(super_pinkie.run_settings_guard(lambda _: None))


if __name__ == "__main__":
    unittest.main()
