"""app/windows_bridge.py: NativeBridge.open_external -- a thin webbrowser.open(url)
wrapper, zero direct test coverage anywhere in tests/*.py.

open_external(url) only does: isinstance(url, str) and url.startswith(("https://",
"http://")) -> webbrowser.open(url) unchanged. No scheme normalization, no further
validation of what follows the prefix, no try/except around webbrowser.open. This
file pins that exact current behavior by name: which prefixes pass, which inputs
are silently ignored, the case-sensitivity of the prefix check, and that an
exception from webbrowser.open propagates unchanged.

All webbrowser.open calls are mocked; no real browser is launched.
"""

import sys
from pathlib import Path
import unittest
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from app import windows_bridge  # noqa: E402


def _bridge():
    return windows_bridge.NativeBridge(None)


class OpenExternalAllowedSchemesTest(unittest.TestCase):
    """https:// and http:// pass straight through to webbrowser.open, unchanged."""

    def test_https_url_passed_through_unchanged(self):
        with mock.patch.object(windows_bridge, "webbrowser") as fake:
            _bridge().open_external("https://example.com/path?x=1")
        fake.open.assert_called_once_with("https://example.com/path?x=1")

    def test_http_url_passed_through_unchanged(self):
        with mock.patch.object(windows_bridge, "webbrowser") as fake:
            _bridge().open_external("http://example.com")
        fake.open.assert_called_once_with("http://example.com")

    def test_bare_prefix_with_malformed_remainder_still_triggers(self):
        # Only the prefix is checked; whatever follows it is not validated further.
        with mock.patch.object(windows_bridge, "webbrowser") as fake:
            _bridge().open_external("https://")
        fake.open.assert_called_once_with("https://")


class OpenExternalNonStringInputTest(unittest.TestCase):
    """Non-string inputs are silently ignored: no call, no exception."""

    def test_none_does_not_trigger_and_does_not_raise(self):
        with mock.patch.object(windows_bridge, "webbrowser") as fake:
            _bridge().open_external(None)
        fake.open.assert_not_called()

    def test_dict_does_not_trigger_and_does_not_raise(self):
        with mock.patch.object(windows_bridge, "webbrowser") as fake:
            _bridge().open_external({"url": "https://example.com"})
        fake.open.assert_not_called()

    def test_int_does_not_trigger_and_does_not_raise(self):
        with mock.patch.object(windows_bridge, "webbrowser") as fake:
            _bridge().open_external(12345)
        fake.open.assert_not_called()


class OpenExternalRejectedSchemeTest(unittest.TestCase):
    """Anything outside the https://, http:// whitelist is silently dropped --
    no call, no logging, no cleanup/rewriting of any kind."""

    def test_ftp_scheme_does_not_trigger(self):
        with mock.patch.object(windows_bridge, "webbrowser") as fake:
            _bridge().open_external("ftp://example.com/file")
        fake.open.assert_not_called()

    def test_javascript_scheme_does_not_trigger(self):
        with mock.patch.object(windows_bridge, "webbrowser") as fake:
            _bridge().open_external("javascript:alert(1)")
        fake.open.assert_not_called()

    def test_file_scheme_does_not_trigger(self):
        with mock.patch.object(windows_bridge, "webbrowser") as fake:
            _bridge().open_external("file:///C:/x")
        fake.open.assert_not_called()

    def test_bare_domain_without_scheme_does_not_trigger(self):
        with mock.patch.object(windows_bridge, "webbrowser") as fake:
            _bridge().open_external("example.com")
        fake.open.assert_not_called()

    def test_empty_string_does_not_trigger(self):
        with mock.patch.object(windows_bridge, "webbrowser") as fake:
            _bridge().open_external("")
        fake.open.assert_not_called()


class OpenExternalCaseSensitivityTest(unittest.TestCase):
    """str.startswith is an exact, case-sensitive match -- locking in the current
    behavior that no case normalization happens."""

    def test_uppercase_scheme_does_not_trigger(self):
        with mock.patch.object(windows_bridge, "webbrowser") as fake:
            _bridge().open_external("HTTPS://example.com")
        fake.open.assert_not_called()

    def test_mixed_case_scheme_does_not_trigger(self):
        with mock.patch.object(windows_bridge, "webbrowser") as fake:
            _bridge().open_external("Http://example.com")
        fake.open.assert_not_called()


class OpenExternalExceptionPropagationTest(unittest.TestCase):
    """open_external has no try/except -- an exception from webbrowser.open
    propagates to the caller unchanged. This is the current behavior being
    pinned, not a bug."""

    def test_webbrowser_open_exception_propagates(self):
        with mock.patch.object(windows_bridge, "webbrowser") as fake:
            fake.open.side_effect = RuntimeError("boom")
            with self.assertRaises(RuntimeError):
                _bridge().open_external("https://example.com")


if __name__ == "__main__":
    unittest.main()
