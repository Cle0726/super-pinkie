"""Regression checks for the isolated one-file candidate observer."""
from pathlib import Path
import sys
import tempfile
import unittest
from unittest import mock
import json
import os
from types import SimpleNamespace

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools/k5-candidate-migration"))
import windows_onefile as probe  # noqa: E402


class OneFileObserverTests(unittest.TestCase):
    def test_startup_observation_duration_is_bounded(self):
        self.assertEqual(probe.startup_timeout(180), 180)
        self.assertEqual(probe.startup_timeout(600), 600)
        for value in (0, 29, 1201, True, "180"):
            with self.subTest(value=value), self.assertRaises(ValueError):
                probe.startup_timeout(value)

    def test_old_control_never_weakens_new_core_identity(self):
        release = {"guard": True, "channel": "release"}
        probe.validate_package_identity(release, "upstream")
        with self.assertRaisesRegex(RuntimeError, "C.le."):
            probe.validate_package_identity(release, "cle")
        current = {**release, "core": "cle", "coreVersion": "2027.1.1", "coreSha256": probe.fixture.CORE}
        probe.validate_package_identity(current, "cle")
        with self.assertRaisesRegex(RuntimeError, "upstream"):
            probe.validate_package_identity(current, "upstream")
        with self.assertRaises(ValueError):
            probe.validate_package_identity(release, "unknown")

    def test_profile_cannot_run_outside_disposable_actions(self):
        with tempfile.TemporaryDirectory() as directory:
            with mock.patch.dict("os.environ", {"GITHUB_ACTIONS": "false", "RUNNER_TEMP": directory}):
                with self.assertRaisesRegex(RuntimeError, "disposable Windows"):
                    probe.isolated_root(Path(directory) / "test")

    def test_fixture_uses_same_guard_and_desktop_state_path(self):
        # The real launcher defaults both sides to LOCALAPPDATA/SuperPinkie.
        # An artificial PINKIE_STATE_ROOT pointing elsewhere produces a false
        # missing-counter alert before the gateway can start.
        from app import super_pinkie, windows_desktop
        with tempfile.TemporaryDirectory() as directory:
            profile = probe.prepare_profile(Path(directory))
            self.assertNotIn("PINKIE_STATE_ROOT", profile.env)
            with mock.patch.dict(os.environ, profile.env, clear=True):
                self.assertEqual(super_pinkie.windows_state_root(), profile.state)
                self.assertEqual(windows_desktop.state_root(), profile.state)

    def test_extracted_resources_must_match_commit_and_version_uniquely(self):
        commit = "a" * 40
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            one = root / "_MEIone"
            one.mkdir()
            (one / "build-info.json").write_text(
                '{"commit":"' + commit + '","version":"2.5.55"}', encoding="utf-8")
            found, info = probe.find_resources(root, commit, "2.5.55")
            # GitHub Windows TEMP can use an 8.3 path (RUNNER~1) while
            # find_resources deliberately resolves its long canonical path.
            self.assertEqual(found, one.resolve())
            self.assertEqual(info["version"], "2.5.55")
            with self.assertRaisesRegex(RuntimeError, "found 0"):
                probe.find_resources(root, commit, "2.5.54")
            two = root / "_MEItwo"
            two.mkdir()
            (two / "build-info.json").write_bytes((one / "build-info.json").read_bytes())
            with self.assertRaisesRegex(RuntimeError, "found 2"):
                probe.find_resources(root, commit, "2.5.55")

    def test_all_seven_synthetic_readouts_are_independent(self):
        samples = {
            "sessions.list": probe.fixture.KEY,
            "chat.history": probe.fixture.TEXT,
            "pinkie.prefs.get": "concise " + probe.fixture.STYLE,
            "agents.files.get": probe.fixture.MEMORY,
            "pinkie.modelSetup.list": "k5fixture k5-model",
            "pinkie.connectors.list": probe.fixture.CONNECTOR + " streamable-http",
            "skills": probe.fixture.SKILL,
        }
        calls = []
        def cli(args):
            calls.append(args)
            return samples[args[2] if args[0] == "gateway" else args[0]]
        result = probe.synthetic_readouts(cli)
        self.assertEqual(len(result), 7)
        self.assertTrue(all(result.values()))
        self.assertTrue(all("--url" not in args for args in calls))
        self.assertTrue(all("--token" not in args for args in calls))
        calls.clear()
        native_calls = []
        def webview(method, params):
            native_calls.append((method, params))
            return {"result": samples[method]}
        self.assertEqual(probe.synthetic_readouts(cli, webview_rpc=webview), result)
        self.assertEqual(calls, [["skills", "list", "--json"]])
        self.assertEqual(len(native_calls), 6)
        self.assertIn(("chat.history", {"sessionKey": probe.fixture.KEY}), native_calls)
        samples["chat.history"] = "empty"
        self.assertFalse(probe.synthetic_readouts(cli, webview_rpc=webview)["chat.history"])
        result = probe.synthetic_readouts(cli)
        self.assertFalse(result["chat.history"])
        self.assertTrue(all(value for key, value in result.items() if key != "chat.history"))

    def test_log_diagnostics_never_copy_raw_fixture_secrets(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            path = root / "process.log"
            path.write_text("gateway failed: private-fixture-secret\n"
                            "ModuleNotFoundError: No module named 'fixture_module'\n", encoding="utf-8")
            summary = probe.summarize_log(path, root)
            self.assertIn("gateway", summary["markers"])
            self.assertIn("failed", summary["markers"])
            self.assertEqual(summary["exception_types"], ["ModuleNotFoundError"])
            self.assertEqual(summary["missing_modules"], ["fixture_module"])
            self.assertNotIn("private-fixture-secret", json.dumps(summary))

    def test_cli_diagnostic_classifies_without_copying_token(self):
        result = SimpleNamespace(stdout="", stderr="unauthorized token private-fixture-secret device identity required 1008", returncode=1)
        summary = probe.summarize_cli_failure(["gateway", "call", "sessions.list"], result)
        self.assertEqual(summary["method"], "sessions.list")
        self.assertIn("unauthorized", summary["markers"])
        self.assertIn("identity required", summary["markers"])
        self.assertIn("1008", summary["markers"])
        self.assertNotIn("private-fixture-secret", json.dumps(summary))


if __name__ == "__main__":
    unittest.main()
