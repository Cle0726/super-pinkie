"""app/inapp_browser_host.py: boundary unit tests for the pure, non-UI helpers
(B157) -- URL normalization, image-size parsing, and the home-file encoding/
path-safety fallback.  No WebView2, no window, no network; only the plain
functions and the one staticmethod that do not touch self.form/self.channel.

parse_args_test.py and sec-sweep-unc-paths.test.mjs already exercise this
file's argv parsing and the UNC-path rejection branch of safe_home_file
respectively -- this file covers everything else untouched by either:

  - parse_args: the four required flags together, every optional flag's
    actual default, and that an unknown flag does not abort parsing.
  - png_size: a well-formed IHDR chunk, and every malformed-input shape
    (empty, too short, wrong signature) falling back to (0, 0) rather than
    raising.
  - local_page: every scheme/host combination that must count as "local"
    (http/https on 127.0.0.1 or localhost, file:///), that a host merely
    containing "127.0.0.1" inside a longer address still counts (startswith,
    not equality), that the signal is case-insensitive, and that an address
    which only mentions localhost inside its query string does not.
  - safe_home_file: the UNC-path guard already has its own coverage, so this
    exercises what comes after it -- a relative path, a path outside the
    home directory, a missing file, a plain file passing through, the
    .openclaw / .openclaw-workspace carve-out in both directions, and that
    "~" expands against the mocked home before the rest of the checks run.
  - _address_to_url: already-absolute URLs pass through untouched (including
    one with an uppercase scheme, since the lowercasing is only used to test
    the prefix), a bare host or host:port is normalized to http/https, a
    trailing dot defeats the "looks like a domain" heuristic, and anything
    with a space (including a second dot-bearing word) falls through to a
    URL-encoded search query.
"""

import struct
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

APP = Path(__file__).resolve().parents[1] / "app"
sys.path.insert(0, str(APP))
import inapp_browser_host as host  # noqa: E402


class ParseArgsTest(unittest.TestCase):
    def test_all_four_required_flags_are_captured(self):
        args = host.parse_args(["--connect", "1234", "--token", "tok",
                                 "--profile", "C:/p", "--state-dir", "C:/s"])
        self.assertEqual(args.connect, 1234)
        self.assertEqual(args.token, "tok")
        self.assertEqual(args.profile, "C:/p")
        self.assertEqual(args.state_dir, "C:/s")

    def test_optional_flags_default_to_falsy_values(self):
        args = host.parse_args(["--connect", "1", "--token", "t",
                                 "--profile", "p", "--state-dir", "s"])
        self.assertEqual(args.control_js, "")
        self.assertEqual(args.proxy_port, 0)
        self.assertEqual(args.owner, 0)
        self.assertFalse(args.restore)
        self.assertFalse(args.hidden)

    def test_an_unrecognized_flag_does_not_abort_parsing(self):
        # parse_known_args, not parse_args: an extra flag from a newer/older
        # launcher must not crash the host process over something unknown.
        args = host.parse_args(["--connect", "1", "--token", "t", "--profile", "p",
                                 "--state-dir", "s", "--restore", "--hidden",
                                 "--future-flag", "xyz"])
        self.assertTrue(args.restore)
        self.assertTrue(args.hidden)

    def test_a_missing_required_flag_exits_rather_than_returning_partial_args(self):
        with self.assertRaises(SystemExit):
            host.parse_args(["--token", "t", "--profile", "p", "--state-dir", "s"])


class PngSizeTest(unittest.TestCase):
    def test_a_well_formed_header_returns_width_and_height(self):
        body = b"\x89PNG\r\n\x1a\n" + b"\x00" * 8 + struct.pack(">II", 100, 200)
        self.assertEqual(host.png_size(body), (100, 200))

    def test_empty_bytes_fall_back_to_zero_zero(self):
        self.assertEqual(host.png_size(b""), (0, 0))

    def test_a_signature_that_is_not_png_falls_back_to_zero_zero(self):
        self.assertEqual(host.png_size(b"not a png" + b"\x00" * 30), (0, 0))

    def test_a_correct_signature_too_short_to_hold_the_dimensions_falls_back(self):
        # signature present but the IHDR width/height bytes were truncated.
        self.assertEqual(host.png_size(b"\x89PNG\r\n\x1a\n" + b"\x00" * 7), (0, 0))


class LocalPageTest(unittest.TestCase):
    def test_none_and_empty_are_not_local(self):
        self.assertFalse(host.local_page(None))
        self.assertFalse(host.local_page(""))

    def test_http_and_https_on_127_0_0_1_or_localhost_are_local(self):
        for url in ("http://127.0.0.1/x", "https://127.0.0.1/x",
                    "http://localhost:8080/", "https://localhost/"):
            self.assertTrue(host.local_page(url), url)

    def test_file_triple_slash_is_local_but_bare_file_scheme_is_not(self):
        self.assertTrue(host.local_page("file:///C:/x.html"))
        self.assertFalse(host.local_page("file://x"))

    def test_matching_is_case_insensitive(self):
        self.assertTrue(host.local_page("HTTP://127.0.0.1:1234/x"))

    def test_a_longer_host_that_merely_starts_with_the_local_prefix_still_counts(self):
        # startswith("http://127.0.0.1"), not an exact-host comparison -- any
        # address sharing that prefix (e.g. a different host on the same
        # loopback octet range) is treated as local too.
        self.assertTrue(host.local_page("http://127.0.0.123/x"))

    def test_localhost_named_only_inside_the_query_string_is_not_local(self):
        self.assertFalse(host.local_page("http://example.com/?x=http://127.0.0.1"))


class SafeHomeFileTest(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.home = Path(self._tmp.name).resolve()
        self.addCleanup(self._tmp.cleanup)
        patcher = mock.patch.object(Path, "home", return_value=self.home)
        patcher.start()
        self.addCleanup(patcher.stop)

    def write(self, *parts, text="x"):
        path = self.home.joinpath(*parts)
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")
        return path

    def test_an_ordinary_file_under_home_passes_through_resolved(self):
        path = self.write("ok.txt")
        self.assertEqual(host.safe_home_file(str(path)), path)

    def test_a_tilde_prefixed_path_expands_against_the_mocked_home(self):
        self.write("ok.txt")
        self.assertEqual(host.safe_home_file("~/ok.txt"), self.home / "ok.txt")

    def test_a_relative_path_is_rejected_before_any_resolving(self):
        with self.assertRaises(ValueError):
            host.safe_home_file("relative.txt")

    def test_a_path_outside_the_home_directory_is_rejected(self):
        with tempfile.TemporaryDirectory() as other:
            outside = Path(other) / "x.txt"
            outside.write_text("x", encoding="utf-8")
            with self.assertRaises(ValueError):
                host.safe_home_file(str(outside))

    def test_a_missing_file_is_rejected(self):
        with self.assertRaises(ValueError):
            host.safe_home_file(str(self.home / "missing.txt"))

    def test_dot_ssh_is_blocked_even_though_it_is_inside_home(self):
        path = self.write(".ssh", "id_rsa")
        with self.assertRaises(ValueError):
            host.safe_home_file(str(path))

    def test_dot_openclaw_config_is_blocked(self):
        path = self.write(".openclaw", "config.json", text="{}")
        with self.assertRaises(ValueError):
            host.safe_home_file(str(path))

    def test_dot_openclaw_workspace_subfolder_is_the_one_carved_out_exception(self):
        path = self.write(".openclaw", "workspace", "note.txt")
        self.assertEqual(host.safe_home_file(str(path)), path)

    def test_a_dot_openclaw_prefixed_sibling_folder_is_blocked_like_the_real_one(self):
        # parts[0].startswith(".openclaw-") -- a renamed/variant config dir
        # must not slip through just because it is not an exact name match.
        path = self.write(".openclaw-extra", "x.txt")
        with self.assertRaises(ValueError):
            host.safe_home_file(str(path))


class AddressToUrlTest(unittest.TestCase):
    def test_blank_or_whitespace_only_goes_home(self):
        self.assertEqual(host.BrowserApp._address_to_url(""), host.HOME_URL)
        self.assertEqual(host.BrowserApp._address_to_url("   "), host.HOME_URL)

    def test_an_already_absolute_url_passes_through_unchanged(self):
        self.assertEqual(host.BrowserApp._address_to_url("https://example.com/x"),
                          "https://example.com/x")
        # the prefix check lowercases its own copy for comparison but returns
        # the original text, so an uppercase scheme survives untouched too.
        self.assertEqual(host.BrowserApp._address_to_url("HTTP://EXAMPLE.COM"),
                          "HTTP://EXAMPLE.COM")
        self.assertEqual(host.BrowserApp._address_to_url("about:blank"), "about:blank")

    def test_a_bare_domain_is_promoted_to_https(self):
        self.assertEqual(host.BrowserApp._address_to_url("example.com"),
                          "https://example.com")

    def test_localhost_and_127_0_0_1_are_promoted_to_http_not_https(self):
        self.assertEqual(host.BrowserApp._address_to_url("localhost:8080"),
                          "http://localhost:8080")
        self.assertEqual(host.BrowserApp._address_to_url("127.0.0.1:9999"),
                          "http://127.0.0.1:9999")

    def test_a_trailing_dot_defeats_the_looks_like_a_domain_heuristic(self):
        # text.endswith(".") is explicitly excluded even though "." in text
        # is true -- it falls through to a search query instead of a bare host.
        self.assertEqual(host.BrowserApp._address_to_url("example.com."),
                          host.SEARCH_URL + "example.com.")

    def test_any_text_containing_a_space_becomes_a_url_encoded_search_query(self):
        self.assertEqual(host.BrowserApp._address_to_url("hello world"),
                          host.SEARCH_URL + "hello%20world")
        # two dot-bearing words with a space between them still is not a host.
        self.assertEqual(host.BrowserApp._address_to_url("a.b c.d"),
                          host.SEARCH_URL + "a.b%20c.d")

    def test_non_ascii_search_text_is_percent_encoded(self):
        self.assertEqual(host.BrowserApp._address_to_url("\u5355\u8bcd \u5c0f\u6e38\u620f"),
                          host.SEARCH_URL + "%E5%8D%95%E8%AF%8D%20%E5%B0%8F%E6%B8%B8%E6%88%8F")


if __name__ == "__main__":
    unittest.main()
