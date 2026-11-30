"""app/legacy_panel_argv.py: open_web -- a thin webbrowser.open(url) wrapper never
directly tested.

tests/legacy_panel_argv_test.py only covers open_folder_command/open_folder and
npm_install_command; open_web itself has zero direct calls anywhere in tests/*.py.
It passes its argument straight through to webbrowser.open with no validation,
filtering, or encoding of any kind, and has no try/except -- an exception from
webbrowser.open propagates unchanged. This file pins that current behavior by
name.

All webbrowser.open calls are mocked; no real browser is launched.
"""

import sys
from pathlib import Path
import unittest
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from app import legacy_panel_argv  # noqa: E402


class OpenWebPassthroughTest(unittest.TestCase):
    """The url reaches webbrowser.open unchanged -- no cleaning, no encoding."""

    def test_https_url_passed_through_unchanged(self):
        with mock.patch.object(legacy_panel_argv, "webbrowser") as browser:
            legacy_panel_argv.open_web("https://example.com/path?x=1")
        browser.open.assert_called_once_with("https://example.com/path?x=1")

    def test_url_with_spaces_and_unicode_passed_through_unchanged(self):
        url = "https://example.com/路径 with space"
        with mock.patch.object(legacy_panel_argv, "webbrowser") as browser:
            legacy_panel_argv.open_web(url)
        browser.open.assert_called_once_with(url)

    def test_non_http_scheme_is_not_filtered(self):
        # open_web does no scheme checking at all -- whatever is passed in goes
        # straight to webbrowser.open, including file:// and javascript: values.
        for url in ("file:///C:/x", "javascript:alert(1)", "ftp://example.com"):
            with mock.patch.object(legacy_panel_argv, "webbrowser") as browser:
                legacy_panel_argv.open_web(url)
            browser.open.assert_called_once_with(url)


class OpenWebEmptyAndNoneInputTest(unittest.TestCase):
    """Empty string and None are not special-cased; both reach webbrowser.open."""

    def test_empty_string_still_reaches_webbrowser_open(self):
        with mock.patch.object(legacy_panel_argv, "webbrowser") as browser:
            legacy_panel_argv.open_web("")
        browser.open.assert_called_once_with("")

    def test_none_still_reaches_webbrowser_open(self):
        with mock.patch.object(legacy_panel_argv, "webbrowser") as browser:
            legacy_panel_argv.open_web(None)
        browser.open.assert_called_once_with(None)


class OpenWebExceptionPropagationTest(unittest.TestCase):
    """No try/except in open_web: webbrowser.open's own exception is not caught."""

    def test_webbrowser_open_exception_propagates_unchanged(self):
        with mock.patch.object(
            legacy_panel_argv, "webbrowser",
            **{"open.side_effect": RuntimeError("no browser found")},
        ):
            with self.assertRaises(RuntimeError):
                legacy_panel_argv.open_web("https://example.com")


if __name__ == "__main__":
    unittest.main()
