"""Boundary tests for app/browser_vpn_core.py's pure helpers (B153).

Covers build_config with an empty subscription and with special characters,
free_port's fallback when the preferred port is already taken, and
browser_proxy_arguments at its None/string-port edges. Never starts the real
mihomo binary or any subprocess -- these are pure-function/socket tests.
"""

import json
import socket
import sys
import unittest
from pathlib import Path

APP = Path(__file__).resolve().parents[1] / "app"
sys.path.insert(0, str(APP))
import browser_vpn_core as core  # noqa: E402


class BuildConfigEmptySubscriptionTest(unittest.TestCase):
    def test_empty_proxy_list_falls_back_to_direct_and_stays_valid(self):
        config = core.build_config([], 41010, 41011, "secret")
        self.assertEqual(config["proxies"], [])
        self.assertEqual(config["proxy-groups"][0]["proxies"], ["DIRECT"])
        self.assertEqual(config["rules"], ["MATCH,PINKIE"])
        self.assertEqual(config["bind-address"], "127.0.0.1")
        self.assertFalse(config["allow-lan"])
        self.assertEqual(config["tun"], {"enable": False})
        # Must still be valid JSON even with nothing subscribed yet.
        json.dumps(config)

    def test_empty_proxy_list_with_selected_name_does_not_crash(self):
        # `selected` can't be found in an empty name list -- must not raise.
        config = core.build_config([], 41012, 41013, "secret", selected="Ghost")
        self.assertEqual(config["proxy-groups"][0]["proxies"], ["DIRECT"])


class FreePortOccupiedTest(unittest.TestCase):
    def test_preferred_port_already_bound_falls_back_to_a_new_one(self):
        holder = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        holder.bind(("127.0.0.1", 0))
        taken_port = holder.getsockname()[1]
        try:
            port = core.free_port(taken_port)
        finally:
            holder.close()
        self.assertNotEqual(port, taken_port)
        self.assertGreater(port, 0)

    def test_preferred_zero_returns_some_free_port(self):
        port = core.free_port(0)
        self.assertGreater(port, 0)

    def test_returned_port_is_actually_bindable(self):
        # free_port only probes-and-releases; sanity-check the handoff is real.
        port = core.free_port(0)
        sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        try:
            sock.bind(("127.0.0.1", port))
        finally:
            sock.close()


class BuildConfigSpecialCharactersTest(unittest.TestCase):
    def test_password_and_name_with_special_characters_survive_untouched(self):
        name = "\U0001F1ED\U0001F1F0 香港 \"A\" <test>"
        proxies = [{
            "name": name,
            "type": "trojan",
            "server": "a.example.com",
            "port": 443,
            "password": "p@ss:w0rd/\\'\"<>&\n\t",
        }]
        config = core.build_config(proxies, 41020, 41021, "secret", selected=name)
        self.assertEqual(config["proxies"][0]["password"], "p@ss:w0rd/\\'\"<>&\n\t")
        self.assertEqual(config["proxy-groups"][0]["proxies"], [name])
        text = json.dumps(config, ensure_ascii=False)
        self.assertIn("p@ss:w0rd", text)

    def test_selected_name_with_zero_width_character_still_reorders_group(self):
        proxies = [
            {"name": "A", "type": "trojan", "server": "a.example.com", "port": 443, "password": "x"},
            {"name": "B​", "type": "trojan", "server": "b.example.com", "port": 443, "password": "y"},
        ]
        config = core.build_config(proxies, 41022, 41023, "secret", selected="B​")
        self.assertEqual(config["proxy-groups"][0]["proxies"], ["B​", "A"])


class BrowserProxyArgumentsBoundaryTest(unittest.TestCase):
    def test_none_port_disables_proxying_same_as_zero(self):
        self.assertEqual(core.browser_proxy_arguments(None), [])

    def test_numeric_string_port_is_coerced_to_int(self):
        args = core.browser_proxy_arguments("40999")
        self.assertIn("--proxy-server=http://127.0.0.1:40999", args)


if __name__ == "__main__":
    unittest.main()
