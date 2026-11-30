"""app/windows_desktop.py: kill_process_tree -- the command it builds, its default
timeout, and how it fails are all mocked away, never pinned.

Every reference to kill_process_tree in tests/windows_close_cleanup_test.py is a
mock.patch.object(windows_desktop, "kill_process_tree", ...) swap: the real function
body never runs there, and nothing asserts the exact taskkill argv it builds, the
timeout value it passes through, or that hidden_process_kwargs()'s dict actually
reaches subprocess.run. This file calls the real function with subprocess.run mocked
one level down instead, so the command line, timeout, stdio redirection, and the
hidden_process_kwargs() passthrough are all pinned by name.

All subprocess.run and hidden_process_kwargs calls are mocked; no real process is
started or killed.
"""

import subprocess
import sys
from pathlib import Path
import unittest
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from app import windows_desktop  # noqa: E402


class KillProcessTreeCommandTest(unittest.TestCase):
    """The taskkill argv, default timeout, and stdio redirection it builds."""

    def test_command_line_is_exact_with_int_pid(self):
        with mock.patch.object(windows_desktop.subprocess, "run") as run:
            windows_desktop.kill_process_tree(4242)
        args, kwargs = run.call_args
        self.assertEqual(args[0], ["taskkill", "/PID", "4242", "/T", "/F"])

    def test_string_pid_is_also_coerced_through_str(self):
        with mock.patch.object(windows_desktop.subprocess, "run") as run:
            windows_desktop.kill_process_tree("4242")
        args, _kwargs = run.call_args
        self.assertEqual(args[0], ["taskkill", "/PID", "4242", "/T", "/F"])

    def test_default_timeout_is_8(self):
        with mock.patch.object(windows_desktop.subprocess, "run") as run:
            windows_desktop.kill_process_tree(100)
        _args, kwargs = run.call_args
        self.assertEqual(kwargs["timeout"], 8)

    def test_custom_timeout_overrides_default(self):
        with mock.patch.object(windows_desktop.subprocess, "run") as run:
            windows_desktop.kill_process_tree(100, timeout=30)
        _args, kwargs = run.call_args
        self.assertEqual(kwargs["timeout"], 30)

    def test_stdout_and_stderr_are_devnull(self):
        with mock.patch.object(windows_desktop.subprocess, "run") as run:
            windows_desktop.kill_process_tree(100)
        _args, kwargs = run.call_args
        self.assertEqual(kwargs["stdout"], subprocess.DEVNULL)
        self.assertEqual(kwargs["stderr"], subprocess.DEVNULL)


class KillProcessTreeHiddenKwargsTest(unittest.TestCase):
    """hidden_process_kwargs()'s dict is expanded as-is into subprocess.run's kwargs."""

    def test_hidden_process_kwargs_dict_reaches_subprocess_run(self):
        sentinel = {"creationflags": 0x08000000, "startupinfo": object()}
        with mock.patch.object(windows_desktop, "hidden_process_kwargs", return_value=sentinel), \
                mock.patch.object(windows_desktop.subprocess, "run") as run:
            windows_desktop.kill_process_tree(100)
        _args, kwargs = run.call_args
        self.assertEqual(kwargs["creationflags"], sentinel["creationflags"])
        self.assertIs(kwargs["startupinfo"], sentinel["startupinfo"])

    def test_empty_hidden_process_kwargs_adds_nothing_extra(self):
        with mock.patch.object(windows_desktop, "hidden_process_kwargs", return_value={}), \
                mock.patch.object(windows_desktop.subprocess, "run") as run:
            windows_desktop.kill_process_tree(100)
        _args, kwargs = run.call_args
        self.assertNotIn("creationflags", kwargs)
        self.assertNotIn("startupinfo", kwargs)


class KillProcessTreeFailureModeTest(unittest.TestCase):
    """subprocess.run's exceptions propagate as-is: the function has no try/except."""

    def test_timeout_expired_propagates(self):
        with mock.patch.object(
            windows_desktop.subprocess, "run",
            side_effect=subprocess.TimeoutExpired(cmd="taskkill", timeout=8),
        ):
            with self.assertRaises(subprocess.TimeoutExpired):
                windows_desktop.kill_process_tree(100)

    def test_os_error_propagates(self):
        with mock.patch.object(
            windows_desktop.subprocess, "run", side_effect=OSError("taskkill not found"),
        ):
            with self.assertRaises(OSError):
                windows_desktop.kill_process_tree(100)


class KillProcessTreePidEdgeCaseTest(unittest.TestCase):
    """No pid validation: zero, negative, and non-numeric-looking values pass through."""

    def test_pid_zero_is_not_special_cased(self):
        with mock.patch.object(windows_desktop.subprocess, "run") as run:
            windows_desktop.kill_process_tree(0)
        args, _kwargs = run.call_args
        self.assertEqual(args[0], ["taskkill", "/PID", "0", "/T", "/F"])

    def test_negative_pid_is_not_special_cased(self):
        with mock.patch.object(windows_desktop.subprocess, "run") as run:
            windows_desktop.kill_process_tree(-7)
        args, _kwargs = run.call_args
        self.assertEqual(args[0], ["taskkill", "/PID", "-7", "/T", "/F"])


if __name__ == "__main__":
    unittest.main()
