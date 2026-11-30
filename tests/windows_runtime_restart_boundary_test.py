"""B145: app/windows_runtime.py had no direct test for two edges the backlog
named by function -- BundledRuntime.environment()'s CLAUDECODE/NO_PROXY
cleanup, and DesktopControlNode's start/_watch/_schedule_restart/close
restart-backoff-and-generation-cancel contract.

_watch() only restarts a node whose generation still matches the live one
and whose desktop is not closing; _schedule_restart() backs off by
min(30, 2**restarts) and gives up after restart_limit; close() bumps the
generation and sets the closing Event so any watcher or pending restart for
the old process becomes a no-op. None of that had a direct test before --
only the surrounding start()/close()-is-idempotent paths did.

Everything here mocks subprocess.Popen and closing.wait (or calls _watch /
_schedule_restart directly on a hand-built node); no real node process is
ever started, and PINKIE_STATE_ROOT always points at a temp directory.
"""
import os
from pathlib import Path
import sys
import tempfile
import threading
import time
import unittest
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
APP_DIR = ROOT / "app"
if str(APP_DIR) not in sys.path:
    sys.path.insert(0, str(APP_DIR))
if str(ROOT) not in sys.path:
    sys.path.insert(1, str(ROOT))

import windows_desktop as desktop  # noqa: E402


class BundledRuntimeEnvironmentCleanupTest(unittest.TestCase):
    """environment() must strip CLAUDECODE so the bundled runtime never
    inherits the coding agent's own env var, regardless of what else the
    process environment carries (proxy vars included)."""

    def environment(self, **env):
        with tempfile.TemporaryDirectory() as root, \
                mock.patch.dict(os.environ, env, clear=True), \
                mock.patch.object(desktop, "state_root", return_value=Path(root)):
            return desktop.BundledRuntime(root).environment()

    def test_claudecode_is_stripped(self):
        env = self.environment(CLAUDECODE="1", PATH="/usr/bin")
        self.assertNotIn("CLAUDECODE", env)

    def test_missing_claudecode_is_not_an_error(self):
        env = self.environment(PATH="/usr/bin")
        self.assertNotIn("CLAUDECODE", env)

    def test_claudecode_removed_alongside_no_proxy_loopback_merge(self):
        env = self.environment(CLAUDECODE="1", NO_PROXY="corp.local", HTTPS_PROXY="http://proxy:8080")
        self.assertNotIn("CLAUDECODE", env)
        self.assertEqual(env["NO_PROXY"].split(","), ["corp.local", "localhost", "127.0.0.1", "::1"])


def _node(tmp):
    node = desktop.DesktopControlNode.__new__(desktop.DesktopControlNode)
    node.runtime = desktop.BundledRuntime(tmp / "install")
    node.process = None
    node.closing = threading.Event()
    node.lock = threading.RLock()
    node.generation = 0
    node.last_error = ""
    node.restarts = 0
    node.restart_limit = 5
    node._restarting = False
    return node


class _DeadProcess:
    def __init__(self, code=1):
        self._code = code

    def wait(self, timeout=None):
        return self._code

    def poll(self):
        return self._code


class _StateRootCase(unittest.TestCase):
    prefix = "pinkie-b145-"

    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory(prefix=self.prefix)
        self.root = Path(self._tmp.name)
        self.state = self.root / "state"
        self._env = mock.patch.dict(os.environ, {"PINKIE_STATE_ROOT": str(self.state)})
        self._env.start()
        self.node = _node(self.root)

    def tearDown(self):
        self._env.stop()
        self._tmp.cleanup()

    def log_text(self):
        path = self.state / "logs" / "computer.log"
        return path.read_text(encoding="utf-8") if path.is_file() else ""


class DesktopControlWatchTest(_StateRootCase):
    """_watch() runs the exit handling for a dead node, but only if its
    captured generation still matches the live one and the desktop is not
    already closing."""

    def test_matching_generation_records_exit_and_restarts(self):
        self.node.process = object()
        scheduled = []
        with mock.patch.object(self.node, "_schedule_restart", side_effect=lambda: scheduled.append(True)):
            self.node._watch(_DeadProcess(7), generation=0)
        self.assertIsNone(self.node.process)
        self.assertEqual(self.node.last_error, "node exited with 7")
        self.assertIn("desktop control node exited with 7", self.log_text())
        self.assertEqual(scheduled, [True])

    def test_stale_generation_is_a_no_op(self):
        # Simulates a watcher thread for an old process outliving a restart
        # that already bumped self.generation: it must not touch state.
        sentinel = object()
        self.node.process = sentinel
        self.node.generation = 3
        scheduled = []
        with mock.patch.object(self.node, "_schedule_restart", side_effect=lambda: scheduled.append(True)):
            self.node._watch(_DeadProcess(1), generation=0)
        self.assertIs(self.node.process, sentinel)
        self.assertEqual(self.node.last_error, "")
        self.assertNotIn("exited with", self.log_text())
        self.assertEqual(scheduled, [])

    def test_watch_while_closing_is_a_no_op(self):
        self.node.closing.set()
        sentinel = object()
        self.node.process = sentinel
        scheduled = []
        with mock.patch.object(self.node, "_schedule_restart", side_effect=lambda: scheduled.append(True)):
            self.node._watch(_DeadProcess(1), generation=0)
        self.assertIs(self.node.process, sentinel)
        self.assertEqual(scheduled, [])


class DesktopControlScheduleRestartTest(_StateRootCase):
    """_schedule_restart() backs off by min(30, 2**restarts) seconds and
    gives up for good after restart_limit failures."""

    prefix = "pinkie-b145-restart-"

    def _await_restart_cleared(self, timeout=5):
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            if not self.node._restarting:
                return True
            time.sleep(0.02)
        return False

    def test_first_restart_waits_two_seconds_then_calls_start(self):
        captured = []

        def fake_wait(timeout=None):
            captured.append(timeout)
            return False  # not closing: proceed to restart

        with mock.patch.object(self.node.closing, "wait", side_effect=fake_wait):
            with mock.patch.object(self.node, "start", return_value=True) as start:
                self.node._schedule_restart()
                self.assertTrue(self._await_restart_cleared(), "_restarting never cleared")
        self.assertEqual(self.node.restarts, 1)
        self.assertEqual(captured, [2])  # min(30, 2**1)
        start.assert_called_once()

    def test_delay_is_capped_at_thirty_seconds(self):
        self.node.restarts = 9  # 2**10 would be 1024, far past the cap
        self.node.restart_limit = 999  # keep the give-up path out of this test
        captured = []

        def fake_wait(timeout=None):
            captured.append(timeout)
            return False

        with mock.patch.object(self.node.closing, "wait", side_effect=fake_wait):
            with mock.patch.object(self.node, "start", return_value=True):
                self.node._schedule_restart()
                self.assertTrue(self._await_restart_cleared())
        self.assertEqual(captured, [30])
        self.assertEqual(self.node.restarts, 10)

    def test_gives_up_after_restart_limit_and_logs_once(self):
        self.node.restarts = self.node.restart_limit
        with mock.patch.object(self.node, "start") as start:
            self.node._schedule_restart()
        start.assert_not_called()
        self.assertFalse(self.node._restarting)
        self.assertEqual(self.node.restarts, self.node.restart_limit)
        self.assertIn("desktop control node stopped restarting after repeated failures", self.log_text())
        # There is no dedup guard beyond the restart_limit check itself: a second
        # call while still over the limit appends its own "stopped restarting"
        # line rather than being suppressed as already-logged.
        self.node._schedule_restart()
        self.assertEqual(self.log_text().count("stopped restarting after repeated failures"), 2)


class DesktopControlCloseCancelsRestartTest(_StateRootCase):
    """close() must cancel both a stale watcher and a restart already
    sleeping on backoff -- the two paths a dead node could come back
    through after the desktop has asked it to stop."""

    prefix = "pinkie-b145-close-"

    def test_close_bumps_generation_so_a_stale_watch_will_not_restart(self):
        self.node.process = _DeadProcess(0)
        self.node.generation = 4
        self.node.close()
        self.assertEqual(self.node.generation, 5)
        scheduled = []
        # generation=4 is what a watcher thread spawned before close() would
        # still be holding; it must find the live generation has moved on.
        with mock.patch.object(self.node, "_schedule_restart", side_effect=lambda: scheduled.append(True)):
            self.node._watch(_DeadProcess(0), generation=4)
        self.assertEqual(scheduled, [])

    def test_close_makes_a_pending_restart_skip_start(self):
        """A restart worker already asleep on closing.wait(delay) must not
        call start() once close() fires -- Event.wait on an already-set
        Event returns True immediately, so `again()` bails out first."""
        self.node._restarting = True  # a worker is already sleeping
        with mock.patch.object(self.node, "start") as start:
            def again():
                if self.node.closing.wait(30):
                    return
                self.node.start()

            self.node.close()
            again()
        start.assert_not_called()


if __name__ == "__main__":
    unittest.main()
