"""B143: app/windows_elevated.py edge-case coverage for start_elevated and ElevatedProcess.

start_elevated() and the ElevatedProcess it returns had no dedicated test file:
a declined UAC prompt, a "success" return with a null process handle, the
still-running vs. exited split in poll(), and wait()'s timeout-to-milliseconds
conversion were all unverified. tests/windows_resize_test.py already pins
follow_native_resize's happy path (cursor tracking, DPI-scaled minimum,
swapped buttons) via its injectable ``user`` parameter; this file adds the
boundary cases that are this module's own responsibility: an already-invalid
window handle, an unreadable cursor position, and a held button that never
releases on its own and must be cut off by the deadline.

Everything here mocks ctypes.WinDLL / ctypes.windll with create=True (the
same technique tests/windows_glass_test.py already uses), so it runs on any
platform without starting a real elevated process, a real window, or a real
timer.
"""
import ctypes
import time
import unittest
from types import SimpleNamespace
from unittest import mock

from app import windows_elevated as elevated


class FakeShell32:
    """Just enough shell32 for start_elevated: capture the SHELLEXECUTEINFO and report success/failure."""

    def __init__(self, succeed=True, hprocess=777, result=1):
        self.succeed = succeed
        self.hprocess = hprocess
        self.result = result
        self.calls = []

    def ShellExecuteExW(self, pointer):
        info = pointer._obj
        self.calls.append(info)
        if self.succeed:
            info.hProcess = self.hprocess
            return self.result
        info.hProcess = 0
        return 0


class FakeKernel32:
    """Just enough kernel32 for ElevatedProcess: pid, wait state, exit code, terminate."""

    def __init__(self, pid=4242, exit_code=259, signaled=False):  # 259 == STILL_ACTIVE
        self.pid = pid
        self.exit_code = exit_code
        self.signaled = signaled
        self.waits = []
        self.terminated = []

    def GetProcessId(self, handle):
        return self.pid

    def WaitForSingleObject(self, handle, timeout_ms):
        self.waits.append(timeout_ms)
        return 0 if self.signaled else 0x102  # WAIT_OBJECT_0 (exited) vs WAIT_TIMEOUT (still running)

    def GetExitCodeProcess(self, handle, pointer):
        pointer._obj.value = self.exit_code
        return 1

    def TerminateProcess(self, handle, code):
        self.terminated.append(code)
        return 1


def _with_kernel(kernel):
    return mock.patch.object(ctypes, "windll", create=True, new=SimpleNamespace(kernel32=kernel))


class StartElevatedTests(unittest.TestCase):
    def start(self, shell32, command, cwd="C:\\work"):
        with mock.patch.object(ctypes, "WinDLL", return_value=shell32, create=True):
            return elevated.start_elevated(list(command), cwd)

    def test_the_command_line_and_directory_reach_shellexecuteexw_unmangled(self):
        shell32 = FakeShell32()
        kernel = FakeKernel32(pid=321)
        with _with_kernel(kernel):
            process = self.start(shell32, ("C:\\Program Files\\app.exe", "--flag", "a value with spaces"))
        info = shell32.calls[0]
        self.assertEqual(info.lpFile, "C:\\Program Files\\app.exe")
        self.assertEqual(info.lpParameters, '--flag "a value with spaces"')
        self.assertEqual(info.lpDirectory, "C:\\work")
        self.assertEqual(info.lpVerb, "runas")
        self.assertEqual(info.nShow, 7)  # SW_SHOWMINNOACTIVE -- never SW_HIDE, see Show-Foreground
        self.assertEqual(process.pid, 321)

    def test_a_declined_uac_prompt_raises_oserror_with_the_real_win32_code(self):
        shell32 = FakeShell32(succeed=False)
        with mock.patch.object(ctypes, "get_last_error", return_value=1223, create=True), \
             mock.patch.object(ctypes, "FormatError", return_value="The operation was canceled by the user.", create=True):
            with self.assertRaises(OSError) as caught:
                self.start(shell32, ("C:\\app.exe",))
        self.assertEqual(caught.exception.winerror, 1223)
        self.assertIn("canceled", caught.exception.strerror)

    def test_a_null_process_handle_is_a_failure_even_when_the_call_reports_success(self):
        # ShellExecuteExW can return nonzero (success) yet still hand back a
        # null hProcess for some failure classes; both halves must be checked.
        shell32 = FakeShell32(succeed=True, hprocess=0, result=1)
        with mock.patch.object(ctypes, "get_last_error", return_value=5, create=True), \
             mock.patch.object(ctypes, "FormatError", return_value="Access is denied.", create=True):
            with self.assertRaises(OSError) as caught:
                self.start(shell32, ("C:\\app.exe",))
        self.assertEqual(caught.exception.winerror, 5)


class ElevatedProcessTests(unittest.TestCase):
    def test_poll_distinguishes_still_running_from_exited_with_its_real_code(self):
        kernel = FakeKernel32(pid=99, signaled=False)
        with _with_kernel(kernel):
            process = elevated.ElevatedProcess(handle=0xABCD)
            self.assertEqual(process.pid, 99)
            self.assertIsNone(process.poll())  # not yet signaled: still running
            kernel.signaled = True
            kernel.exit_code = 7
            self.assertEqual(process.poll(), 7)

    def test_wait_converts_seconds_to_milliseconds_and_none_to_infinite(self):
        kernel = FakeKernel32(signaled=True, exit_code=3)
        with _with_kernel(kernel):
            process = elevated.ElevatedProcess(handle=1)
            self.assertEqual(process.wait(), 3)
            self.assertEqual(process.wait(timeout=2.5), 3)
        # wait() blocks via one WaitForSingleObject call, then poll() peeks
        # again with timeout=0 before reading the exit code -- two calls per wait().
        self.assertEqual(kernel.waits, [0xFFFFFFFF, 0, 2500, 0])

    def test_terminate_asks_windows_to_kill_the_process_it_wraps(self):
        kernel = FakeKernel32()
        with _with_kernel(kernel):
            process = elevated.ElevatedProcess(handle=55)
            process.terminate()
        self.assertEqual(kernel.terminated, [1])


class HeldButtonUser32:
    """GetAsyncKeyState always reports the button held: only the deadline ends this loop."""

    def __init__(self, start_rect, cursor_positions):
        self.start_rect = start_rect
        self.cursor_positions = list(cursor_positions)
        self._cursor_index = 0
        self.moves = []

    def GetWindowRect(self, handle, pointer):
        pointer._obj.left, pointer._obj.top, pointer._obj.right, pointer._obj.bottom = self.start_rect
        return 1

    def GetCursorPos(self, pointer):
        index = min(self._cursor_index, len(self.cursor_positions) - 1)
        pointer._obj.x, pointer._obj.y = self.cursor_positions[index]
        self._cursor_index += 1
        return 1

    def GetAsyncKeyState(self, button):
        return -0x8000  # high bit set: the drag never ends on its own

    def GetSystemMetrics(self, index):
        return 0

    def GetDpiForWindow(self, handle):
        return 96

    def SetWindowPos(self, handle, after, x, y, width, height, flags):
        self.moves.append((x, y, width, height))
        return 1


class UnreadableHandleUser32(HeldButtonUser32):
    """GetWindowRect and/or GetCursorPos fail, as they do for a handle that is already gone."""

    def __init__(self, window_rect_ok=True, cursor_ok=True):
        super().__init__(start_rect=(0, 0, 1000, 800), cursor_positions=[(0, 0)])
        self.window_rect_ok = window_rect_ok
        self.cursor_ok = cursor_ok

    def GetWindowRect(self, handle, pointer):
        if not self.window_rect_ok:
            return 0
        return super().GetWindowRect(handle, pointer)

    def GetCursorPos(self, pointer):
        if not self.cursor_ok:
            return 0
        return super().GetCursorPos(pointer)


class FollowNativeResizeEdgeCaseTests(unittest.TestCase):
    def test_an_already_invalid_window_handle_is_refused_before_touching_the_cursor(self):
        user = UnreadableHandleUser32(window_rect_ok=False)
        self.assertFalse(elevated.follow_native_resize(0xDEAD, "e", user=user, sleep=lambda _: None))
        self.assertEqual(user.moves, [])

    def test_a_cursor_position_that_cannot_be_read_also_refuses_the_drag(self):
        user = UnreadableHandleUser32(cursor_ok=False)
        self.assertFalse(elevated.follow_native_resize(1, "e", user=user, sleep=lambda _: None))
        self.assertEqual(user.moves, [])

    def test_a_button_held_past_the_deadline_stops_the_loop_instead_of_hanging_forever(self):
        user = HeldButtonUser32(start_rect=(0, 0, 1000, 800), cursor_positions=[(0, 0), (50, 0)])
        # One call to set `ends`, then while-condition checks: two true, one false (deadline hit).
        clock = iter([0.0, 0.01, 0.05, 0.2])
        with mock.patch.object(time, "monotonic", side_effect=lambda: next(clock)):
            moved = elevated.follow_native_resize(1, "e", user=user, sleep=lambda _: None, deadline=0.1)
        self.assertTrue(moved)  # it did move once before the deadline cut the loop short
        self.assertEqual(user.moves, [(0, 0, 1050, 800)])


if __name__ == "__main__":
    unittest.main()
