"""Boundary tests for the PowerShell template strings in app/windows_ps_templates.py.

This module has no Python functions of its own (confirmed: zero top-level
`def`) -- it only holds PowerShell source as module-level string constants
that other modules concatenate and write to .ps1 files. So "pure-function
 boundary tests" here means asserting the static shape of those strings --
the @@TITLE@@ placeholder and its escaping, how ConvertTo-Argument quotes a
value, and the order -NoProfile/-File/-Status/-Owner/-Version are
concatenated in -- without starting a real powershell.exe.
"""
import re
import unittest

from app.windows_ps_templates import (
    PINKIE_WPF_PS,
    PROGRESS_WINDOW_PS,
    UPDATE_UI_PS,
)


class TitlePlaceholderTest(unittest.TestCase):
    def test_title_placeholder_is_declared_once_and_replaced_once_with_escaping(self):
        # New-PinkieWindow puts @@TITLE@@ in the XAML Title="..." attribute,
        # then replaces it with [Security.SecurityElement]::Escape($Title) so a
        # title containing & or < cannot break out of the attribute or inject markup.
        self.assertEqual(PINKIE_WPF_PS.count("@@TITLE@@"), 2)
        declare = PINKIE_WPF_PS.index('Title="@@TITLE@@"')
        replace = PINKIE_WPF_PS.index("$xaml.Replace('@@TITLE@@'")
        self.assertGreater(replace, declare)
        self.assertIn("[Security.SecurityElement]::Escape($Title)", PINKIE_WPF_PS)

    def test_no_other_double_at_markers_are_left_in_the_wpf_template(self):
        # Only one placeholder family lives in this template; a stray @@...@@
        # left over from an old/renamed marker would mean a silent non-substitution.
        markers = set(re.findall(r"@@[A-Z_]+@@", PINKIE_WPF_PS))
        self.assertEqual(markers, {"@@TITLE@@"})


class ProgressWindowAssemblyTest(unittest.TestCase):
    def test_progress_window_inlines_foreground_and_wpf_helpers_in_order(self):
        # PROGRESS_WINDOW_PS = <param block> + FOREGROUND_PS + PINKIE_WPF_PS + <body>.
        # Confirm both helper blocks actually landed inside the combined
        # template, and that Show-Foreground (needed by New-PinkieWindow's
        # caller) is defined before New-PinkieWindow is used.
        self.assertIn("function Show-Foreground($Window)", PROGRESS_WINDOW_PS)
        self.assertIn("function New-PinkieWindow(", PROGRESS_WINDOW_PS)
        self.assertLess(
            PROGRESS_WINDOW_PS.index("function Show-Foreground($Window)"),
            PROGRESS_WINDOW_PS.index("function New-PinkieWindow("),
        )


class ConvertToArgumentTest(unittest.TestCase):
    def test_wraps_in_double_quotes_without_escaping_embedded_quotes(self):
        # ConvertTo-Argument is a naive '"' + $Value + '"' wrap: unlike the
        # Python-side ps_single_quoted (app/windows_desktop.py, already covered
        # by tests/windows_ps_quote_test.py), it does not double or otherwise
        # escape a '"' inside $Value. Every caller in this file must therefore
        # only ever feed it strings known not to contain a double quote --
        # paths and version numbers, never arbitrary user text.
        match = re.search(r"function ConvertTo-Argument\(\[string\]\$Value\) \{ (.+?) \}", UPDATE_UI_PS)
        self.assertIsNotNone(match)
        self.assertEqual(match.group(1), "'\"' + $Value + '\"'")

    def test_progress_launch_wraps_every_path_like_argument_but_leaves_the_pid_bare(self):
        # Start-UpdateProgressWindow builds $info.Arguments by string
        # concatenation. -File/-Status/-Version each carry a path or
        # free-form string and must go through ConvertTo-Argument so a
        # Chinese- or space-containing path survives as a single PowerShell
        # argument token instead of being split or mis-parsed. -Owner is a
        # numeric $PID and is the one argument deliberately left unquoted.
        start = UPDATE_UI_PS.index("$info.Arguments =")
        end = UPDATE_UI_PS.index("$info.UseShellExecute")
        block = UPDATE_UI_PS[start:end]
        self.assertEqual(block.count("(ConvertTo-Argument"), 3)
        self.assertIn("-File ' + (ConvertTo-Argument $ProgressScript)", block)
        self.assertIn("-Status ' + (ConvertTo-Argument $ProgressFile)", block)
        self.assertIn("-Version ' + (ConvertTo-Argument $Version)", block)
        self.assertIn("-Owner ' + $PID + '", block)

    def test_no_profile_is_the_first_token_of_the_progress_launch_arguments(self):
        start = UPDATE_UI_PS.index("$info.Arguments =")
        end = UPDATE_UI_PS.index("$info.UseShellExecute")
        block = UPDATE_UI_PS[start:end].strip()
        self.assertTrue(block.startswith("$info.Arguments = '-NoProfile -ExecutionPolicy Bypass -STA -File '"))


if __name__ == "__main__":
    unittest.main()
