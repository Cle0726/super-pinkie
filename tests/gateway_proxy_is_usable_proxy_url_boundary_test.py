"""Boundary tests for app/gateway_proxy.py's `_is_usable_proxy_url`.

`_is_usable_proxy_url` is the gate `takeover()` uses before handing a
root-config `proxyUrl` to HTTP_PROXY/HTTPS_PROXY: a typo'd or garbage URL
(bare host, unknown scheme, no host at all) cannot be routed through either,
so the function must refuse it rather than let takeover() disable the
operator's proxy block for a URL the gateway cannot actually use. The
existing gateway_proxy_test.py (GatewayProxyTest/SupervisorProxyTest/
LoopbackProbeTest) only exercises this function indirectly through
repair()/proxy_url()/takeover() with already-valid URLs; none of them probe
_is_usable_proxy_url's own truth table or its urlsplit() failure path. This
file pins that truth table directly -- including scheme case-insensitivity,
every _PROXY_SCHEMES variant, userinfo and IPv4/IPv6 hosts, and the one input
shape that makes urlsplit() itself raise ValueError (a malformed bracketed
IPv6 host) -- so a change to the scheme whitelist, the hostname check, or the
exception handling fails here first instead of surfacing only as a silently
mishandled proxyUrl at startup.

Pure function, no network/filesystem/subprocess: runs anywhere Python runs.
"""
import sys
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from app.gateway_proxy import _is_usable_proxy_url  # noqa: E402


class AcceptedProxyUrlsTest(unittest.TestCase):
    """Every scheme _PROXY_SCHEMES lists, with a real hostname, is usable --
    including the socks4a/socks5h DNS-through-proxy variants, userinfo
    before the host, and IPv4/bracketed-IPv6 hosts, not just the plain
    http(s) case."""

    def test_all_whitelisted_schemes_with_host_are_usable(self):
        for scheme in ("http", "https", "socks4", "socks4a", "socks5", "socks5h"):
            with self.subTest(scheme=scheme):
                self.assertTrue(_is_usable_proxy_url(f"{scheme}://proxy.example.com:1080"))

    def test_scheme_matching_is_case_insensitive(self):
        for value in ("HTTP://proxy.example.com", "Https://proxy.example.com",
                      "SOCKS5H://proxy.example.com"):
            with self.subTest(value=value):
                self.assertTrue(_is_usable_proxy_url(value))

    def test_trailing_slash_or_path_does_not_affect_usability(self):
        for value in ("http://proxy.example.com/", "https://proxy.example.com/some/path",
                      "socks5://proxy.example.com:1080/"):
            with self.subTest(value=value):
                self.assertTrue(_is_usable_proxy_url(value))

    def test_userinfo_before_host_still_parses_hostname(self):
        # urlsplit treats the part before '@' as userinfo and still exposes
        # .hostname for the part after it -- a proxy URL with embedded
        # credentials is still usable.
        for value in ("http://user:pass@proxy.example.com:3128",
                      "socks5://user@proxy.example.com"):
            with self.subTest(value=value):
                self.assertTrue(_is_usable_proxy_url(value))

    def test_ipv4_and_bracketed_ipv6_hosts_are_usable(self):
        for value in ("http://127.0.0.1:8080", "http://[::1]:8080",
                      "https://[2001:db8::1]:443"):
            with self.subTest(value=value):
                self.assertTrue(_is_usable_proxy_url(value))


class RejectedProxyUrlsReturnFalseTest(unittest.TestCase):
    """Anything that is not a scheme-in-whitelist + non-empty-hostname URL
    comes back False so takeover() leaves the operator's proxy block alone
    instead of disabling it for a URL it cannot route through."""

    def test_scheme_outside_whitelist_is_false(self):
        for value in ("ftp://proxy.example.com", "ssh://proxy.example.com",
                      "file:///etc/hosts"):
            with self.subTest(value=value):
                self.assertFalse(_is_usable_proxy_url(value))

    def test_missing_scheme_is_false(self):
        for value in ("proxy.example.com", "//proxy.example.com", "proxy.example.com:1080"):
            with self.subTest(value=value):
                self.assertFalse(_is_usable_proxy_url(value))

    def test_scheme_present_but_hostname_empty_is_false(self):
        for value in ("http:///path", "http://", "socks5://:1080"):
            with self.subTest(value=value):
                self.assertFalse(_is_usable_proxy_url(value))

    def test_empty_or_blank_string_is_false(self):
        for value in ("", "   ", "\t\n"):
            with self.subTest(value=value):
                self.assertFalse(_is_usable_proxy_url(value))

    def test_none_is_false(self):
        # urlsplit(None) does not raise here (it degrades to an all-empty
        # bytes split result), so the function reaches its normal
        # scheme/hostname check rather than the except ValueError branch --
        # pin the observed False rather than assuming it goes through the
        # exception path.
        self.assertFalse(_is_usable_proxy_url(None))

    def test_malformed_bracketed_ipv6_host_raises_value_error_and_is_caught(self):
        # An unterminated or non-hex bracketed host is the one shape that
        # makes urlsplit() itself raise ValueError ("Invalid IPv6 URL" /
        # "does not appear to be an IPv4 or IPv6 address"); the function's
        # try/except must turn that into False, not let it propagate up
        # through takeover().
        for value in ("http://[invalid", "http://[::1", "http://[gg::1]"):
            with self.subTest(value=value):
                self.assertFalse(_is_usable_proxy_url(value))


class NonStringInputRaisesRatherThanSilentlyFalseTest(unittest.TestCase):
    """Non-string, non-None input is not special-cased: it reaches
    urlsplit()/the membership check and surfaces its own TypeError/
    AttributeError instead of being swallowed into False. Pinning this
    documents the real contract so a future change that adds a broad
    except (turning these into False) is a visible, deliberate change."""

    def test_int_raises_attribute_error(self):
        with self.assertRaises(AttributeError):
            _is_usable_proxy_url(123)

    def test_dict_raises_type_error(self):
        with self.assertRaises(TypeError):
            _is_usable_proxy_url({"url": "http://proxy.example.com"})

    def test_list_raises_type_error(self):
        with self.assertRaises(TypeError):
            _is_usable_proxy_url([])


if __name__ == "__main__":
    unittest.main()
