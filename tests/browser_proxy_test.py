import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "app"))
import browser_proxy  # noqa: E402

CLASH = {"ProxyEnable": 1, "ProxyServer": "127.0.0.1:7890", "ProxyOverride": "localhost;127.*;<local>"}


class BrowserProxyTest(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.root = Path(self.dir.name)
        self.config = self.root / "openclaw.json"
        self.config.write_text(json.dumps({"browser": {"extraArgs": ["--force-dark-mode"]}, "gateway": {"port": 18789}}), encoding="utf-8")

    def tearDown(self):
        self.dir.cleanup()

    def read(self):
        return json.loads(self.config.read_text(encoding="utf-8"))

    def apply(self, setting=None, registry=None):
        return browser_proxy.apply(self.config, self.root, setting, reader=lambda: dict(registry or {}))

    def test_follow_system_proxy_by_default_and_unlock_navigation(self):
        result = self.apply(registry=CLASH)
        browser = self.read()["browser"]
        self.assertEqual(browser["extraArgs"], ["--force-dark-mode", "--proxy-server=127.0.0.1:7890", "--proxy-bypass-list=localhost;127.*;<local>"])
        # OpenClaw refuses every navigation of a proxied browser under its default policy.
        self.assertEqual(browser["ssrfPolicy"], {"dangerouslyAllowPrivateNetwork": True})
        self.assertEqual(result["mode"], "system")
        self.assertIn("127.0.0.1:7890", result["effective"])
        self.assertEqual(self.read()["gateway"], {"port": 18789})

    def test_system_proxy_turned_off_later_removes_only_our_args(self):
        self.apply(registry=CLASH)
        result = self.apply(registry={"ProxyEnable": 0, "ProxyServer": "127.0.0.1:7890"})
        self.assertEqual(self.read()["browser"], {"extraArgs": ["--force-dark-mode"]})
        self.assertIn("直接连接", result["effective"])

    def test_pac_script(self):
        self.apply(registry={"AutoConfigURL": "http://127.0.0.1:7890/pac"})
        self.assertIn("--proxy-pac-url=http://127.0.0.1:7890/pac", self.read()["browser"]["extraArgs"])

    def test_custom_proxy_validation_and_switching(self):
        result = self.apply({"mode": "custom", "server": "socks5://127.0.0.1:7891"}, registry=CLASH)
        self.assertEqual(result["server"], "socks5://127.0.0.1:7891")
        self.assertIn("--proxy-server=socks5://127.0.0.1:7891", self.read()["browser"]["extraArgs"])
        self.assertEqual(self.apply({"mode": "custom", "server": "10.0.0.2:8080"})["server"], "http://10.0.0.2:8080")
        for bad in ["", "user:pw@1.2.3.4:80", "127.0.0.1", "127.0.0.1:99999", "a b:80", "1.1.1.1:80;--x"]:
            with self.assertRaises(ValueError, msg=bad):
                self.apply({"mode": "custom", "server": bad})
        # A rejected value leaves the last good setting in place.
        self.assertIn("--proxy-server=http://10.0.0.2:8080", self.read()["browser"]["extraArgs"])
        self.apply({"mode": "off"}, registry=CLASH)
        self.assertEqual(self.read()["browser"], {"extraArgs": ["--force-dark-mode"]})

    def test_hand_written_proxy_and_policy_are_left_alone(self):
        self.config.write_text(json.dumps({"browser": {"extraArgs": ["--proxy-server=1.2.3.4:1"],
                                                        "ssrfPolicy": {"dangerouslyAllowPrivateNetwork": False}}}), encoding="utf-8")
        result = self.apply(registry=CLASH)
        self.assertEqual(self.read()["browser"]["extraArgs"], ["--proxy-server=1.2.3.4:1"])
        self.assertIn("手动", result["effective"])
        self.config.write_text(json.dumps({"browser": {"ssrfPolicy": {"dangerouslyAllowPrivateNetwork": True}}}), encoding="utf-8")
        self.apply(registry=CLASH)
        self.apply({"mode": "off"})
        self.assertEqual(self.read()["browser"], {"ssrfPolicy": {"dangerouslyAllowPrivateNetwork": True}})

    def test_policy_keys_match_the_strict_openclaw_schema(self):
        # OpenClaw 2026.7.1-2: browser.ssrfPolicy is .strict() with exactly these keys.
        allowed = {"dangerouslyAllowPrivateNetwork", "allowedHostnames", "hostnameAllowlist"}
        for registry in (CLASH, {"AutoConfigURL": "http://127.0.0.1:7890/pac"}):
            self.apply(registry=registry)
            self.assertLessEqual(set(self.read()["browser"].get("ssrfPolicy", {})), allowed)

    def test_retired_key_written_by_2_5_36_is_repaired_on_start(self):
        # 2.5.36 wrote allowPrivateNetwork and recorded it as its own mark.
        self.config.write_text(json.dumps({"browser": {"extraArgs": ["--proxy-server=127.0.0.1:7897"],
                                                        "ssrfPolicy": {"allowPrivateNetwork": True}}}), encoding="utf-8")
        (self.root / "browser-proxy.json").write_text(json.dumps({"mode": "system", "applied": {
            "args": ["--proxy-server=127.0.0.1:7897"], "allowPrivate": True}}), encoding="utf-8")
        self.apply(registry={"ProxyEnable": 1, "ProxyServer": "127.0.0.1:7897"})
        self.assertEqual(self.read()["browser"], {"extraArgs": ["--proxy-server=127.0.0.1:7897"],
                                                  "ssrfPolicy": {"dangerouslyAllowPrivateNetwork": True}})
        # Turning the proxy off still removes the mark under its new name.
        self.apply(registry={})
        self.assertNotIn("browser", self.read())

    def test_retired_key_is_repaired_even_next_to_hand_written_proxy_flags(self):
        self.config.write_text(json.dumps({"browser": {"extraArgs": ["--proxy-server=1.2.3.4:1"],
                                                        "ssrfPolicy": {"allowPrivateNetwork": False, "allowedHostnames": ["a"]}}}), encoding="utf-8")
        self.apply(registry=CLASH)
        self.assertEqual(self.read()["browser"]["ssrfPolicy"], {"dangerouslyAllowPrivateNetwork": False, "allowedHostnames": ["a"]})

    def test_missing_registry_or_config_is_harmless(self):
        self.config.unlink()
        result = browser_proxy.apply(self.config, self.root, reader=lambda: (_ for _ in ()).throw(OSError("no key")))
        self.assertEqual(result["system"], "没有开代理")
        self.assertFalse(self.config.exists())

    def test_custom_proxy_port_boundaries(self):
        # Port 0 and anything >= 65536 are rejected; 1 and 65535 are the valid edges.
        for bad in ["127.0.0.1:0", "127.0.0.1:65536", "127.0.0.1:099999"]:
            with self.assertRaises(ValueError, msg=bad):
                browser_proxy.normalize_custom(bad)
        self.assertEqual(browser_proxy.normalize_custom("127.0.0.1:1"), "http://127.0.0.1:1")
        self.assertEqual(browser_proxy.normalize_custom("127.0.0.1:65535"), "http://127.0.0.1:65535")

    def test_custom_proxy_ipv6_loopback(self):
        # Bracketed IPv6 loopback is accepted bare and with an explicit scheme;
        # an unbracketed or malformed host is rejected rather than silently mis-parsed.
        self.assertEqual(browser_proxy.normalize_custom("[::1]:1080"), "http://[::1]:1080")
        self.assertEqual(browser_proxy.normalize_custom("socks5://[::1]:1081"), "socks5://[::1]:1081")
        for bad in ["::1:1080", "[::1:1080", "[]:1080"]:
            with self.assertRaises(ValueError, msg=bad):
                browser_proxy.normalize_custom(bad)

    def test_system_proxy_with_malformed_server_value_is_ignored(self):
        # ProxyServer values containing whitespace (as seen from a half-written
        # registry value) are rejected rather than producing a broken --proxy-server flag.
        self.assertIsNone(browser_proxy.system_proxy(lambda: {"ProxyEnable": 1, "ProxyServer": "127.0.0.1: 7890"}))
        self.assertIsNone(browser_proxy.system_proxy(lambda: {"ProxyEnable": 1, "ProxyServer": ""}))


if __name__ == "__main__":
    unittest.main()
