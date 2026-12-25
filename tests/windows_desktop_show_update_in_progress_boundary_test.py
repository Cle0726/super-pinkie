import ctypes
import unittest
from unittest import mock

from app import windows_desktop as desktop


class ShowUpdateInProgressBoundaryTests(unittest.TestCase):
    """Boundary coverage for windows_desktop.show_update_in_progress.

    Every existing reference to this function in the test suite (e.g.
    tests/windows_desktop_hotspot_test.py's
    "show_update_in_progress": lambda version: calls.append(...)) replaces
    the function wholesale with a mock, so its real body -- message
    composition, the append_log call sitting outside the try block, the
    MessageBoxW call, and the blanket except that swallows it -- had never
    actually run. ctypes.windll only exists on Windows, so it is patched
    with create=True to work on every CI platform; no real window is shown.
    """

    def _patched_windll(self):
        library = mock.MagicMock()
        return mock.patch.object(ctypes, 'windll', library, create=True), library

    def test_message_box_receives_fixed_title_and_flag_with_version_in_body(self):
        patcher, library = self._patched_windll()
        with patcher, mock.patch.object(desktop, 'append_log'):
            desktop.show_update_in_progress('2.5.51')
        args = library.user32.MessageBoxW.call_args.args
        self.assertIsNone(args[0])
        self.assertIn('2.5.51', args[1])
        self.assertEqual(args[2], 'Super Pinkie')
        self.assertEqual(args[3], 0x40)

    def test_log_is_written_with_the_version_regardless_of_message_box_outcome(self):
        patcher, library = self._patched_windll()
        with patcher, mock.patch.object(desktop, 'append_log') as log:
            desktop.show_update_in_progress('9.9.9')
        log.assert_called_once()
        self.assertEqual(log.call_args.args[0], 'launcher')
        self.assertIn('9.9.9', log.call_args.args[1])

    def test_message_box_failure_is_swallowed_but_log_already_happened(self):
        patcher, library = self._patched_windll()
        library.user32.MessageBoxW.side_effect = OSError('no desktop session')
        with patcher, mock.patch.object(desktop, 'append_log') as log:
            desktop.show_update_in_progress('1.0.0')  # must not raise
        log.assert_called_once()

    def test_append_log_failure_is_not_caught_and_propagates(self):
        # append_log() runs before the try/except that guards MessageBoxW,
        # so unlike a MessageBoxW failure, this one is not swallowed --
        # locking the current ordering in as the behavior under test.
        patcher, library = self._patched_windll()
        with patcher, mock.patch.object(desktop, 'append_log', side_effect=RuntimeError('disk full')):
            with self.assertRaisesRegex(RuntimeError, 'disk full'):
                desktop.show_update_in_progress('1.0.0')
        library.user32.MessageBoxW.assert_not_called()

    def test_special_characters_in_version_are_inserted_without_escaping_or_crashing(self):
        for version in ('1.0"quoted"', "it's\\here", '', 'é中文🎉', None):
            with self.subTest(version=version):
                patcher, library = self._patched_windll()
                with patcher, mock.patch.object(desktop, 'append_log') as log:
                    desktop.show_update_in_progress(version)
                message = library.user32.MessageBoxW.call_args.args[1]
                self.assertIn(str(version), message)
                self.assertIn(str(version), log.call_args.args[1])

    def test_consecutive_calls_are_independent_with_no_dedup_or_shared_state(self):
        patcher, library = self._patched_windll()
        with patcher, mock.patch.object(desktop, 'append_log') as log:
            desktop.show_update_in_progress('1.0.0')
            desktop.show_update_in_progress('2.0.0')
        self.assertEqual(log.call_count, 2)
        self.assertEqual(library.user32.MessageBoxW.call_count, 2)
        first, second = library.user32.MessageBoxW.call_args_list
        self.assertIn('1.0.0', first.args[1])
        self.assertIn('2.0.0', second.args[1])


if __name__ == '__main__':
    unittest.main()
