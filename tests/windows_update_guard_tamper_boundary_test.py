"""app/windows_update_guard.py: tamper and failure-mode boundaries none of the existing
suites reach directly.

windows_update_metadata_test.py only pins verify_signed_latest's happy path and its
"no guard.mjs / latest not a dict / subprocess raises" fail-closed cases -- always with a
bundled node.exe present. guard_native_test.py exercises verify_guard_counter only through
a full real guard.mjs round trip (well-formed counter.json, then one HMAC-breaking edit).
windows_update_guard_hotspot_test.py's CounterReadRetryTest only covers the PermissionError
retry loop before the JSON is even parsed. windows_desktop_split_runtime_test.py calls
lock_tampered_guard_counter exactly once, through the windows_desktop re-export, with both
node and guard.mjs present and the call succeeding.

None of those reach:
  - verify_signed_latest: --public-key is only added to the command when one is passed in;
    a missing bundled node.exe falls back to shutil.which("node") instead of failing closed.
  - verify_guard_counter: the structural/identity gate ahead of the HMAC compare -- wrong
    schema, events not a list, an identity field (channel/version/commit/manifestSha) that
    drifted from the current bundle, or mac/chainMac/updatedAt that are not strings.
  - lock_tampered_guard_counter: a missing node or guard.mjs returns False without ever
    calling subprocess.run; an exception raised by the node call is swallowed, not
    propagated; its own node.is_file() re-check after the shutil.which fallback (verify_
    signed_latest only checks node.name there, not is_file() again -- the two functions
    are not symmetric).

全部走临时目录 + mock subprocess.run / shutil.which，不起真实 node 进程，不碰真实系统代理或注册表。
"""

import json
import subprocess
import sys
from pathlib import Path
import tempfile
import unittest
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from app import windows_update_guard as guard  # noqa: E402

VERSION = "2.5.99"


def _temp_dir(case):
    tmp = tempfile.TemporaryDirectory(prefix="pinkie-guard-boundary-")
    case.addCleanup(tmp.cleanup)
    return Path(tmp.name)


def _bundle_with_node_and_guard(root):
    node = root / "runtime" / "bin" / "node.exe"
    script = root / "installer" / "guard" / "guard.mjs"
    for path in (node, script):
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text("", encoding="utf-8")
    return node, script


class VerifySignedLatestPublicKeyAndNodeFallbackTest(unittest.TestCase):
    def setUp(self):
        self.root = _temp_dir(self)
        self.node, self.script = _bundle_with_node_and_guard(self.root)

    def _run_capture(self, **kwargs):
        seen = {}

        def run(command, **_kwargs):
            seen["command"] = command
            return subprocess.CompletedProcess(command, 0)

        with mock.patch.object(guard.subprocess, "run", side_effect=run):
            result = guard.verify_signed_latest(self.root, {"version": "9.9.9"}, "a.exe", "ab" * 32, **kwargs)
        return result, seen["command"]

    def test_public_key_is_only_added_to_the_command_when_given(self):
        ok, command = self._run_capture()
        self.assertTrue(ok)
        self.assertNotIn("--public-key", command)

        ok, command = self._run_capture(public_key="k1")
        self.assertTrue(ok)
        self.assertIn("--public-key", command)
        self.assertEqual(command[command.index("--public-key") + 1], "k1")

    def test_missing_bundled_node_falls_back_to_system_node_via_which(self):
        self.node.unlink()
        system_node = self.root / "system-node"
        system_node.write_text("", encoding="utf-8")
        seen = {}

        def run(command, **_kwargs):
            seen["command"] = command
            return subprocess.CompletedProcess(command, 0)

        with mock.patch.object(guard.shutil, "which", return_value=str(system_node)), \
                mock.patch.object(guard.subprocess, "run", side_effect=run):
            self.assertTrue(guard.verify_signed_latest(self.root, {"version": "9.9.9"}, "a.exe", "ab" * 32))
        self.assertEqual(seen["command"][0], str(system_node))

    def test_no_bundled_and_no_system_node_fails_closed_without_running_anything(self):
        self.node.unlink()
        with mock.patch.object(guard.shutil, "which", return_value=None), \
                mock.patch.object(guard.subprocess, "run", side_effect=AssertionError("must not run")):
            self.assertFalse(guard.verify_signed_latest(self.root, {"version": "9.9.9"}, "a.exe", "ab" * 32))


class VerifyGuardCounterStructureBoundaryTest(unittest.TestCase):
    """每条都要在到达 HMAC 比较之前就被结构/身份检查挡下，不是因为密钥不对才失败。"""

    def setUp(self):
        self.root = _temp_dir(self)
        (self.root / "build-info.json").write_text(
            json.dumps({"guard": True, "channel": "release", "version": VERSION}), encoding="utf-8")
        self.app_state = self.root / "state"
        (self.app_state / "guard").mkdir(parents=True)
        self.counter = self.app_state / "guard" / "counter.json"

    @staticmethod
    def base_counter(**overrides):
        value = {
            "schema": 1,
            "channel": "release",
            "version": VERSION,
            "commit": "",
            "manifestSha": "",
            "events": [],
            "updatedAt": "2026-01-01T00:00:00Z",
            "mac": "ab",
            "chainMac": "cd",
        }
        value.update(overrides)
        return value

    def write(self, value):
        self.counter.write_text(json.dumps(value), encoding="utf-8")

    def test_schema_other_than_1_fails_closed(self):
        for schema in (0, 2, "1", None):
            with self.subTest(schema=schema):
                self.write(self.base_counter(schema=schema))
                self.assertFalse(guard.verify_guard_counter(self.root, self.app_state))

    def test_events_not_a_list_fails_closed(self):
        for events in ("x", {}, None, 1):
            with self.subTest(events=events):
                self.write(self.base_counter(events=events))
                self.assertFalse(guard.verify_guard_counter(self.root, self.app_state))

    def test_an_identity_field_that_drifted_from_the_current_bundle_fails_closed(self):
        for field, value in (("channel", "dev"), ("version", "9.9.0"), ("commit", "other"), ("manifestSha", "zz")):
            with self.subTest(field=field):
                self.write(self.base_counter(**{field: value}))
                self.assertFalse(guard.verify_guard_counter(self.root, self.app_state))

    def test_non_string_updated_at_mac_or_chain_mac_fails_closed(self):
        for field in ("updatedAt", "mac", "chainMac"):
            with self.subTest(field=field):
                self.write(self.base_counter(**{field: 123}))
                self.assertFalse(guard.verify_guard_counter(self.root, self.app_state))

    def test_a_counter_json_that_is_not_an_object_fails_closed(self):
        for value in ([], "x", 1, None):
            with self.subTest(value=value):
                self.write(value)
                self.assertFalse(guard.verify_guard_counter(self.root, self.app_state))


class LockTamperedGuardCounterFailureBoundaryTest(unittest.TestCase):
    """直接调 app.windows_update_guard.lock_tampered_guard_counter（不经 windows_desktop
    再出口），补「没有 node」「没有 guard.mjs」「node 调用抛异常」三条不跑/不传播的分支，
    以及它在 shutil.which 回退之后会再查一次 node.is_file()——这一步 verify_signed_latest
    没有做，两个函数并不对称。"""

    def setUp(self):
        self.root = _temp_dir(self)
        self.app_state = self.root / "state"

    def test_missing_node_fails_closed_without_running_subprocess(self):
        (self.root / "installer" / "guard").mkdir(parents=True)
        (self.root / "installer" / "guard" / "guard.mjs").write_text("", encoding="utf-8")
        with mock.patch.object(guard.shutil, "which", return_value=None), \
                mock.patch.object(guard.subprocess, "run", side_effect=AssertionError("must not run")):
            self.assertFalse(guard.lock_tampered_guard_counter(self.root, self.app_state))

    def test_missing_guard_script_fails_closed_without_running_subprocess(self):
        node = self.root / "runtime" / "bin" / ("node.exe" if guard.os.name == "nt" else "node")
        node.parent.mkdir(parents=True, exist_ok=True)
        node.write_text("", encoding="utf-8")
        with mock.patch.object(guard.subprocess, "run", side_effect=AssertionError("must not run")):
            self.assertFalse(guard.lock_tampered_guard_counter(self.root, self.app_state))

    def test_a_raised_exception_from_the_node_call_is_swallowed(self):
        _bundle_with_node_and_guard(self.root)
        for error in (subprocess.TimeoutExpired("node", 30), OSError("no node"), ValueError("boom")):
            with self.subTest(error=type(error).__name__), \
                    mock.patch.object(guard.subprocess, "run", side_effect=error):
                self.assertFalse(guard.lock_tampered_guard_counter(self.root, self.app_state))

    def test_falls_back_to_system_node_which_is_re_checked_with_is_file(self):
        (self.root / "installer" / "guard").mkdir(parents=True)
        script = self.root / "installer" / "guard" / "guard.mjs"
        script.write_text("", encoding="utf-8")
        system_node = self.root / "system-node"
        system_node.write_text("", encoding="utf-8")
        seen = {}

        def run(command, **_kwargs):
            seen["command"] = command
            return subprocess.CompletedProcess(command, 0)

        with mock.patch.object(guard.shutil, "which", return_value=str(system_node)), \
                mock.patch.object(guard.subprocess, "run", side_effect=run):
            self.assertTrue(guard.lock_tampered_guard_counter(self.root, self.app_state))
        self.assertEqual(seen["command"][:3], [str(system_node), str(script), "lock-tampered"])

    def test_a_system_node_path_from_which_that_is_not_an_actual_file_still_fails_closed(self):
        (self.root / "installer" / "guard").mkdir(parents=True)
        (self.root / "installer" / "guard" / "guard.mjs").write_text("", encoding="utf-8")
        with mock.patch.object(guard.shutil, "which", return_value=str(self.root / "no-such-node")), \
                mock.patch.object(guard.subprocess, "run", side_effect=AssertionError("must not run")):
            self.assertFalse(guard.lock_tampered_guard_counter(self.root, self.app_state))


if __name__ == "__main__":
    unittest.main()
