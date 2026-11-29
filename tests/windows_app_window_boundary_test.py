"""app/windows_app_window.py: pure-function boundaries not reached by
windows_app_window_test.py's higher-level AppShortcuts.install()/open() tests.

windows_app_window_test.py exercises _safe_shortcut_name, launch_command and
_split_args only indirectly, through install()/the one argv round trip. These
call the functions directly, for the edge cases the existing suite does not
pin by name:

  - _safe_shortcut_name: every illegal-character class at once, control bytes,
    non-ASCII left untouched, an _MAX_SHORTCUT_NAME-exact boundary, and a name
    that still strips to nothing after truncation (not just before it).
  - launch_command: the frozen=None auto-detect branch (sys.frozen missing or
    False), and a script path containing a double quote -- a literal unescaped
    '"' in the quoted command string would terminate the quoting early for
    whatever parses "arguments" back into argv.
  - _split_args: quoted non-ASCII and embedded punctuation, an unterminated
    trailing quote, and consecutive/leading/trailing spaces.

No window, no shortcut is ever created; nothing here touches the real Start
Menu or Desktop.
"""

import sys
import unittest

from app import windows_app_window as appwin


class SafeShortcutNameTest(unittest.TestCase):
    def test_every_illegal_character_class_is_replaced(self):
        # one of each: path separators, reserved punctuation, a control byte.
        name = 'a/b\\c:d*e?f"g<h>i|j\x01k'
        self.assertEqual(appwin._safe_shortcut_name(name), "a_b_c_d_e_f_g_h_i_j_k")

    def test_non_ascii_is_left_untouched(self):
        self.assertEqual(appwin._safe_shortcut_name("单词小游戏 🍅"), "单词小游戏 🍅")

    def test_leading_and_trailing_dots_and_spaces_are_stripped(self):
        self.assertEqual(appwin._safe_shortcut_name("  ..name..  "), "name")

    def test_empty_or_none_falls_back_to_the_default_name(self):
        self.assertEqual(appwin._safe_shortcut_name(""), "作品")
        self.assertEqual(appwin._safe_shortcut_name(None), "作品")

    def test_a_name_made_entirely_of_dots_and_spaces_falls_back_to_the_default_name(self):
        # strip(" .") can empty the whole string, not just trim its edges.
        self.assertEqual(appwin._safe_shortcut_name("..."), "作品")
        self.assertEqual(appwin._safe_shortcut_name("   "), "作品")

    def test_illegal_characters_become_underscores_rather_than_triggering_the_fallback(self):
        # replaced-to-"_" is not the same as stripped-to-"" -- a name that is
        # entirely reserved characters still keeps that many underscores, it
        # does not fall back to the default name.
        self.assertEqual(appwin._safe_shortcut_name('***???"""'), "_________")

    def test_name_at_exactly_the_length_limit_is_kept_whole(self):
        name = "x" * appwin._MAX_SHORTCUT_NAME
        self.assertEqual(appwin._safe_shortcut_name(name), name)

    def test_overlong_name_is_truncated_to_the_limit(self):
        name = "x" * (appwin._MAX_SHORTCUT_NAME + 50)
        result = appwin._safe_shortcut_name(name)
        self.assertEqual(len(result), appwin._MAX_SHORTCUT_NAME)
        self.assertEqual(result, "x" * appwin._MAX_SHORTCUT_NAME)

    def test_truncation_can_expose_new_trailing_dots_or_spaces_that_must_also_strip(self):
        # the cut lands inside a run of dots that was not at the edge before
        # truncation -- stripping only once (before the cut) would leave them.
        name = "x" * (appwin._MAX_SHORTCUT_NAME - 3) + "..." + "y" * 10
        result = appwin._safe_shortcut_name(name)
        self.assertEqual(result, "x" * (appwin._MAX_SHORTCUT_NAME - 3))
        self.assertFalse(result.endswith("."))


class LaunchCommandTest(unittest.TestCase):
    def test_frozen_none_auto_detects_from_sys_frozen_attribute(self):
        # sys.frozen is normally absent on a dev checkout -- frozen=None must
        # read getattr(sys, "frozen", False), not crash on the missing attribute.
        had = hasattr(sys, "frozen")
        previous = getattr(sys, "frozen", None)
        if had:
            del sys.frozen
        try:
            target, arguments = appwin.launch_command("wabc", executable="C:/py.exe", frozen=None,
                                                        script="C:/r/app/super_pinkie.py")
            self.assertEqual(target, "C:/py.exe")
            self.assertEqual(arguments, '"C:/r/app/super_pinkie.py" --app-window wabc')
        finally:
            if had:
                sys.frozen = previous

    def test_frozen_true_ignores_the_script_argument(self):
        target, arguments = appwin.launch_command("wabc", executable="C:/SuperPinkie/超級碧琪.exe",
                                                    frozen=True, script="should/be/ignored.py")
        self.assertEqual(target, "C:/SuperPinkie/超級碧琪.exe")
        self.assertEqual(arguments, "--app-window wabc")

    def test_missing_executable_falls_back_to_sys_executable(self):
        target, _arguments = appwin.launch_command("wabc", executable=None, frozen=True)
        self.assertEqual(target, sys.executable)

    def test_missing_script_falls_back_to_the_module_s_own_directory(self):
        _target, arguments = appwin.launch_command("wabc", executable="C:/py.exe", frozen=False, script=None)
        # same fallback the module computes for itself: super_pinkie.py next to this file.
        from pathlib import Path
        expected_script = str(Path(appwin.__file__).resolve().parent / "super_pinkie.py")
        self.assertEqual(arguments, f'"{expected_script}" --app-window wabc')

    def test_a_double_quote_in_the_script_path_is_not_escaped(self):
        # launch_command wraps the script in its own quotes but never escapes an
        # embedded '"' -- document the current (unescaped) behaviour so a future
        # change here is a deliberate decision, not an accidental regression.
        _target, arguments = appwin.launch_command("wabc", executable="C:/py.exe", frozen=False,
                                                    script='C:/weird"path/super_pinkie.py')
        self.assertEqual(arguments, '"C:/weird"path/super_pinkie.py" --app-window wabc')


class SplitArgsTest(unittest.TestCase):
    def test_single_space_separated_tokens(self):
        self.assertEqual(appwin._split_args("--app-window wabc"), ["--app-window", "wabc"])

    def test_quoted_segment_keeps_its_internal_spaces_together(self):
        self.assertEqual(appwin._split_args('"C:/Program Files/app.py" --app-window wabc'),
                         ["C:/Program Files/app.py", "--app-window", "wabc"])

    def test_quoted_non_ascii_and_punctuation_stay_in_one_token(self):
        self.assertEqual(appwin._split_args('"C:/单词 小游戏/配置.json" --flag'),
                         ["C:/单词 小游戏/配置.json", "--flag"])

    def test_consecutive_and_surrounding_spaces_do_not_produce_empty_tokens(self):
        self.assertEqual(appwin._split_args("  a    b  "), ["a", "b"])

    def test_empty_string_yields_no_tokens(self):
        self.assertEqual(appwin._split_args(""), [])

    def test_an_unterminated_trailing_quote_still_returns_the_tokens_collected_so_far(self):
        # no matching closing quote: everything after the stray '"' (including any
        # spaces) is swallowed into one final token instead of raising.
        self.assertEqual(appwin._split_args('a "b c'), ["a", "b c"])

    def test_a_quote_glued_to_the_middle_of_a_token_toggles_quoting_in_place(self):
        # mirrors how the module's own launch_command wraps a path in '"' without
        # a separating space -- quoting can start/stop mid-token, not just at a
        # token boundary.
        self.assertEqual(appwin._split_args('"C:/a b"c --flag'), ["C:/a bc", "--flag"])


if __name__ == "__main__":
    unittest.main()
