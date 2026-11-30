"""Boundary tests for app/windows_native.py's `run_edge_export(command, timeout, grace)`.

`run_edge_export` is only exercised indirectly today, through
`WindowsNative.handle(...)` -> `export(...)` in tests/windows_native_test.py
(via the `HungEdge`/`finished_edge` fixtures there). Those tests pin the
end-to-end export behaviour (file written, Chinese error text) but never
call `run_edge_export` by name or assert its own return/exception contract
in isolation: what it passes to `subprocess.Popen`, what it returns on a
normal exit, and the exact swallow-errors-then-re-raise sequence
(`_taskkill` -> `process.kill()` -> `process.wait(timeout=grace)`) it runs
on a timeout before propagating `subprocess.TimeoutExpired`.

Mocks `subprocess.Popen` and `app.windows_native._taskkill` directly; never
starts a real process or Edge.
"""
import subprocess
import unittest
from unittest import mock

from app import windows_native


class FakeProcess:
    """Minimal Popen-like stand-in whose wait()/kill() behaviour is scripted."""

    def __init__(self, pid=4321, wait_results=None, kill_error=None):
        self.pid = pid
        self._wait_results = list(wait_results or [])
        self.kill_error = kill_error
        self.wait_calls = []
        self.kill_calls = 0

    def wait(self, timeout=None):
        self.wait_calls.append(timeout)
        result = self._wait_results.pop(0)
        if isinstance(result, Exception):
            raise result
        return result

    def kill(self):
        self.kill_calls += 1
        if self.kill_error is not None:
            raise self.kill_error


class RunEdgeExportNormalExitTest(unittest.TestCase):
    """A process that exits on its own within `timeout` just returns the exit code."""

    def test_returns_process_wait_result(self):
        process = FakeProcess(wait_results=[0])
        with mock.patch.object(windows_native.subprocess, "Popen", return_value=process) as popen:
            result = windows_native.run_edge_export(["edge", "--headless"], timeout=90, grace=5)
        self.assertEqual(result, 0)
        self.assertEqual(process.wait_calls, [90])
        self.assertEqual(process.kill_calls, 0)

    def test_returns_nonzero_exit_code_unchanged(self):
        process = FakeProcess(wait_results=[1])
        with mock.patch.object(windows_native.subprocess, "Popen", return_value=process):
            result = windows_native.run_edge_export(["edge"], timeout=30, grace=5)
        self.assertEqual(result, 1)

    def test_popen_receives_devnull_streams_and_no_window_flag(self):
        process = FakeProcess(wait_results=[0])
        with mock.patch.object(windows_native.subprocess, "Popen", return_value=process) as popen:
            windows_native.run_edge_export(["edge", "--headless"], timeout=90, grace=5)
        _, kwargs = popen.call_args
        self.assertEqual(kwargs["stdin"], subprocess.DEVNULL)
        self.assertEqual(kwargs["stdout"], subprocess.DEVNULL)
        self.assertEqual(kwargs["stderr"], subprocess.DEVNULL)
        # On a non-Windows test runner CREATE_NO_WINDOW doesn't exist; the
        # getattr(..., 0) fallback means the flag is still passed as 0.
        self.assertEqual(kwargs["creationflags"], getattr(subprocess, "CREATE_NO_WINDOW", 0))

    def test_command_passed_through_unchanged(self):
        process = FakeProcess(wait_results=[0])
        command = ["edge.exe", "--headless=new", "--print-to-pdf=out.pdf"]
        with mock.patch.object(windows_native.subprocess, "Popen", return_value=process) as popen:
            windows_native.run_edge_export(command, timeout=90, grace=5)
        args, _ = popen.call_args
        self.assertEqual(args[0], command)


class RunEdgeExportTimeoutTest(unittest.TestCase):
    """On timeout: _taskkill(pid, grace), then kill(), then wait(timeout=grace),
    each independently guarded, then the original TimeoutExpired propagates."""

    def test_timeout_runs_taskkill_then_kill_then_bounded_wait_then_reraises(self):
        timeout_error = subprocess.TimeoutExpired("msedge", 90)
        process = FakeProcess(wait_results=[timeout_error, 0])
        with mock.patch.object(windows_native.subprocess, "Popen", return_value=process), \
                mock.patch.object(windows_native, "_taskkill", create=True) as taskkill:
            with self.assertRaises(subprocess.TimeoutExpired) as caught:
                windows_native.run_edge_export(["edge"], timeout=90, grace=5)
        self.assertIs(caught.exception, timeout_error)
        taskkill.assert_called_once_with(process.pid, 5)
        self.assertEqual(process.kill_calls, 1)
        self.assertEqual(process.wait_calls, [90, 5])

    def test_taskkill_oserror_is_swallowed_and_kill_still_runs(self):
        timeout_error = subprocess.TimeoutExpired("msedge", 90)
        process = FakeProcess(wait_results=[timeout_error, 0])
        with mock.patch.object(windows_native.subprocess, "Popen", return_value=process), \
                mock.patch.object(windows_native, "_taskkill", side_effect=OSError("no taskkill"), create=True):
            with self.assertRaises(subprocess.TimeoutExpired):
                windows_native.run_edge_export(["edge"], timeout=90, grace=5)
        self.assertEqual(process.kill_calls, 1)
        self.assertEqual(process.wait_calls, [90, 5])

    def test_taskkill_subprocess_error_is_swallowed(self):
        timeout_error = subprocess.TimeoutExpired("msedge", 90)
        process = FakeProcess(wait_results=[timeout_error, 0])
        with mock.patch.object(windows_native.subprocess, "Popen", return_value=process), \
                mock.patch.object(windows_native, "_taskkill",
                                   side_effect=subprocess.SubprocessError("boom"), create=True):
            with self.assertRaises(subprocess.TimeoutExpired):
                windows_native.run_edge_export(["edge"], timeout=90, grace=5)
        self.assertEqual(process.kill_calls, 1)

    def test_process_kill_oserror_is_swallowed_and_final_wait_still_runs(self):
        timeout_error = subprocess.TimeoutExpired("msedge", 90)
        process = FakeProcess(wait_results=[timeout_error, 0], kill_error=OSError("already dead"))
        with mock.patch.object(windows_native.subprocess, "Popen", return_value=process), \
                mock.patch.object(windows_native, "_taskkill", create=True) as taskkill:
            with self.assertRaises(subprocess.TimeoutExpired):
                windows_native.run_edge_export(["edge"], timeout=90, grace=5)
        taskkill.assert_called_once_with(process.pid, 5)
        self.assertEqual(process.wait_calls, [90, 5])

    def test_final_bounded_wait_oserror_is_swallowed_but_original_timeout_still_raised(self):
        timeout_error = subprocess.TimeoutExpired("msedge", 90)
        process = FakeProcess(wait_results=[timeout_error, OSError("no pipe")])
        with mock.patch.object(windows_native.subprocess, "Popen", return_value=process), \
                mock.patch.object(windows_native, "_taskkill", create=True):
            with self.assertRaises(subprocess.TimeoutExpired) as caught:
                windows_native.run_edge_export(["edge"], timeout=90, grace=5)
        self.assertIs(caught.exception, timeout_error)

    def test_final_bounded_wait_subprocess_error_is_swallowed(self):
        timeout_error = subprocess.TimeoutExpired("msedge", 90)
        process = FakeProcess(wait_results=[timeout_error, subprocess.SubprocessError("boom")])
        with mock.patch.object(windows_native.subprocess, "Popen", return_value=process), \
                mock.patch.object(windows_native, "_taskkill", create=True):
            with self.assertRaises(subprocess.TimeoutExpired):
                windows_native.run_edge_export(["edge"], timeout=90, grace=5)

    def test_grace_value_used_for_both_taskkill_and_final_wait(self):
        timeout_error = subprocess.TimeoutExpired("msedge", 30)
        process = FakeProcess(wait_results=[timeout_error, 0])
        with mock.patch.object(windows_native.subprocess, "Popen", return_value=process), \
                mock.patch.object(windows_native, "_taskkill", create=True) as taskkill:
            with self.assertRaises(subprocess.TimeoutExpired):
                windows_native.run_edge_export(["edge"], timeout=30, grace=12)
        taskkill.assert_called_once_with(process.pid, 12)
        self.assertEqual(process.wait_calls, [30, 12])


class RunEdgeExportDefaultsTest(unittest.TestCase):
    """Defaults: timeout=EXPORT_TIMEOUT_S, grace=5, when the caller omits them."""

    def test_default_timeout_and_grace_are_used(self):
        process = FakeProcess(wait_results=[0])
        with mock.patch.object(windows_native.subprocess, "Popen", return_value=process):
            windows_native.run_edge_export(["edge"])
        self.assertEqual(process.wait_calls, [windows_native.EXPORT_TIMEOUT_S])

    def test_default_grace_used_on_timeout(self):
        timeout_error = subprocess.TimeoutExpired("msedge", windows_native.EXPORT_TIMEOUT_S)
        process = FakeProcess(wait_results=[timeout_error, 0])
        with mock.patch.object(windows_native.subprocess, "Popen", return_value=process), \
                mock.patch.object(windows_native, "_taskkill", create=True) as taskkill:
            with self.assertRaises(subprocess.TimeoutExpired):
                windows_native.run_edge_export(["edge"])
        taskkill.assert_called_once_with(process.pid, 5)
        self.assertEqual(process.wait_calls, [windows_native.EXPORT_TIMEOUT_S, 5])


if __name__ == "__main__":
    unittest.main()
