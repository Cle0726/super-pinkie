"""Boundary tests for app.inapp_browser_host.local_page.

B159: local_page() used a naive str.startswith() prefix check, so it
treated any URL whose string happened to *start with* one of the allowed
prefixes as local -- including hostnames that merely have localhost/127.0.0.1
as a *prefix of a longer hostname* (suffix spoofing) or userinfo tricks
where the real host is attacker-controlled. This file pins the intended
behaviour: only true loopback hosts (exactly "localhost", or an IPv4
literal in 127.0.0.0/8) and file:/// URLs should count as local.
"""

import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "app"))

import inapp_browser_host as host  # noqa: E402


class LocalPageEmptyInputTest(unittest.TestCase):
    def test_none_and_empty_are_not_local(self):
        self.assertFalse(host.local_page(None))
        self.assertFalse(host.local_page(""))


class LocalPageGenuineLocalTest(unittest.TestCase):
    def test_localhost_variants(self):
        for url in (
            "http://localhost/",
            "https://localhost/",
            "http://localhost:1234/x",
            "HTTP://LOCALHOST:1234/x",
        ):
            self.assertTrue(host.local_page(url), url)

    def test_loopback_ipv4_literal_and_range(self):
        for url in (
            "http://127.0.0.1/",
            "https://127.0.0.1/",
            "http://127.0.0.1:1234/x",
            "http://127.0.0.123/x",
            "http://127.255.255.255/x",
        ):
            self.assertTrue(host.local_page(url), url)

    def test_file_urls(self):
        self.assertTrue(host.local_page("file:///C:/x.html"))
        self.assertFalse(host.local_page("file://x"))

    def test_case_insensitive_scheme_and_host(self):
        self.assertTrue(host.local_page("HTTP://127.0.0.1:1234/x"))
        self.assertTrue(host.local_page("Http://LocalHost/x"))


class LocalPageSuffixSpoofBoundaryTest(unittest.TestCase):
    """The actual B159 regression: a longer hostname that merely starts
    with (or ends with) a trusted token must never be treated as local."""

    def test_localhost_as_hostname_prefix_is_rejected(self):
        self.assertFalse(host.local_page("http://localhost.example.invalid/"))
        self.assertFalse(host.local_page("https://localhost.example.invalid/x"))

    def test_loopback_ip_as_hostname_prefix_is_rejected(self):
        self.assertFalse(host.local_page("http://127.0.0.1.example.invalid/"))

    def test_userinfo_spoof_is_rejected(self):
        # "localhost@" here is HTTP userinfo, not the host; the real host
        # is the attacker-controlled suffix after '@'.
        self.assertFalse(host.local_page("http://localhost@evil.example.invalid/"))
        self.assertFalse(host.local_page("http://127.0.0.1@evil.example.invalid/"))

    def test_query_string_smuggling_is_rejected(self):
        self.assertFalse(host.local_page("http://example.com/?x=http://127.0.0.1"))

    def test_non_loopback_ip_is_rejected(self):
        self.assertFalse(host.local_page("http://128.0.0.1/x"))
        self.assertFalse(host.local_page("http://10.0.0.1/x"))

    def test_out_of_range_octet_is_rejected(self):
        self.assertFalse(host.local_page("http://127.0.0.999/x"))

    def test_ipv6_loopback_is_rejected(self):
        # The pre-B159 implementation never matched IPv6 literals (it only
        # ever checked http(s)://127.0.0.1 / http(s)://localhost string
        # prefixes), so http://[::1]/ was always False. B159 must not widen
        # the accepted set beyond fixing the suffix/userinfo spoof -- an
        # IPv6-literal webview URL is not something any existing caller
        # exercises, so until that's an approved, separate change this
        # stays rejected.
        self.assertFalse(host.local_page("http://[::1]/"))
        self.assertFalse(host.local_page("http://[::1]:1234/x"))
        self.assertFalse(host.local_page("https://[::1]/"))


if __name__ == "__main__":
    unittest.main()
