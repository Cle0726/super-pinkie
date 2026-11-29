import ctypes
import unittest
from unittest import mock

from app import windows_desktop as desktop


class ProcessImageAndStartBoundaryTests(unittest.TestCase):
    """Boundary coverage for windows_desktop.process_image_and_start.

    No test in this repo called this function directly before (existing
    stale-gateway/gateway tests all inject a fake value through
    ``image_of=``), so none of its ctypes plumbing -- the early-return
    guard, the invalid-handle path, the two independent query failures,
    the FILETIME decode arithmetic, and the finally-block CloseHandle --
    had ever actually run. All Win32 calls are mocked; no real process or
    window is touched.
    """

    def _library(self, open_process=1, query_result=1, image_text='C:\\app\\node.exe',
                 times_result=1, high=0, low=0):
        library = mock.Mock()
        library.OpenProcess.return_value = open_process
        close_calls = []
        library.CloseHandle.side_effect = lambda handle: close_calls.append(handle)

        def query(handle, flags, buffer, size_ptr):
            if query_result:
                buffer.value = image_text
            return query_result
        library.QueryFullProcessImageNameW.side_effect = query

        def times(handle, creation, exit_time, kernel_time, user_time):
            if times_result:
                creation.dwHighDateTime = high
                creation.dwLowDateTime = low
            return times_result
        library.GetProcessTimes.side_effect = times
        return library, close_calls

    def _patched(self, library):
        # GetProcessTimes/QueryFullProcessImageNameW are Mocks, not real C
        # functions, so byref()'s normal pointer magic never kicks in --
        # patch it to pass the struct through unchanged so the test's
        # side_effect can write straight into the FILETIME/DWORD the
        # production code allocated, exactly like the real Win32 call
        # would via the pointer.
        return (
            mock.patch.object(desktop.os, 'name', 'nt'),
            mock.patch.object(ctypes, 'WinDLL', return_value=library, create=True),
            mock.patch.object(ctypes, 'byref', side_effect=lambda value: value),
        )

    def test_non_windows_platform_returns_none_without_touching_ctypes(self):
        with mock.patch.object(desktop.os, 'name', 'posix'), \
             mock.patch.object(ctypes, 'WinDLL', side_effect=AssertionError('must not load WinDLL'), create=True):
            self.assertEqual(desktop.process_image_and_start(1234), (None, None))

    def test_falsy_pid_values_return_none_without_touching_ctypes(self):
        for pid in (0, None, ''):
            with self.subTest(pid=pid):
                with mock.patch.object(desktop.os, 'name', 'nt'), \
                     mock.patch.object(ctypes, 'WinDLL', side_effect=AssertionError('must not load WinDLL'), create=True):
                    self.assertEqual(desktop.process_image_and_start(pid), (None, None))

    def test_invalid_handle_returns_none_and_skips_close_handle(self):
        library, close_calls = self._library(open_process=0)
        p1, p2, p3 = self._patched(library)
        with p1, p2, p3:
            self.assertEqual(desktop.process_image_and_start(999), (None, None))
        library.CloseHandle.assert_not_called()

    def test_query_image_failure_leaves_image_none_but_still_reports_start_time(self):
        library, close_calls = self._library(query_result=0, high=0, low=0)
        p1, p2, p3 = self._patched(library)
        with p1, p2, p3:
            image, started = desktop.process_image_and_start(42)
        self.assertIsNone(image)
        self.assertEqual(started, -11644473600.0)
        self.assertEqual(close_calls, [1])

    def test_process_times_failure_leaves_started_none_but_still_reports_image(self):
        library, close_calls = self._library(times_result=0)
        p1, p2, p3 = self._patched(library)
        with p1, p2, p3:
            image, started = desktop.process_image_and_start(42)
        self.assertEqual(image, 'C:\\app\\node.exe')
        self.assertIsNone(started)
        self.assertEqual(close_calls, [1])

    def test_successful_query_decodes_filetime_high_low_into_correct_epoch_seconds(self):
        known_started = 1700000000.0
        ticks = round((known_started + 11644473600) * 10_000_000)
        high = (ticks >> 32) & 0xFFFFFFFF
        low = ticks & 0xFFFFFFFF
        library, close_calls = self._library(high=high, low=low)
        p1, p2, p3 = self._patched(library)
        with p1, p2, p3:
            image, started = desktop.process_image_and_start(42)
        self.assertEqual(image, 'C:\\app\\node.exe')
        self.assertEqual(started, known_started)
        self.assertEqual(close_calls, [1])

    def test_close_handle_called_exactly_once_even_when_query_raises(self):
        library, close_calls = self._library()
        library.QueryFullProcessImageNameW.side_effect = RuntimeError('boom')
        p1, p2, p3 = self._patched(library)
        with p1, p2, p3:
            with self.assertRaisesRegex(RuntimeError, 'boom'):
                desktop.process_image_and_start(42)
        self.assertEqual(close_calls, [1])

    def test_close_handle_called_exactly_once_on_full_success(self):
        library, close_calls = self._library()
        p1, p2, p3 = self._patched(library)
        with p1, p2, p3:
            desktop.process_image_and_start(42)
        self.assertEqual(len(close_calls), 1)


if __name__ == '__main__':
    unittest.main()
