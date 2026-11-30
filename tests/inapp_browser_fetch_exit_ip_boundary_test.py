"""app/inapp_browser.py 的 fetch_exit_ip(proxy_port, timeout) 边界单测（B184）。

纯函数边界测试：urllib.request.build_opener 打桩（不真连网），覆盖：
① proxy_port 的真假值如何决定是否挂 ProxyHandler，以及地址拼接——if proxy_port 的真假判断用的是原始值，
   拼地址时用 int(proxy_port)，两者不是同一个值（例如字符串 "0" 非空为真，但 int("0") == 0，地址会拼成
   127.0.0.1:0）；
② opener.open 用 with 语句（上下文管理器）取响应，timeout 原样传入，不传时默认 8.0；
③ 请求头 User-Agent 与目标 URL（IP_CHECK_URL）固定不变；
④ 响应体为空 bytes 时回退到 "{}"，解析结果所有字段缺省为空串；
⑤ isp 字段优先取 organization，organization 缺失或为空串才落到 isp，两者都没有给空串；
⑥ proxy_port 是非数字字符串时 int() 转换抛 ValueError，原样向上抛出，不吞掉。

只打桩 urllib.request.build_opener 这一个全局单例模块属性（inapp_browser.py 内部用的是函数局部
`import urllib.request`，但它和这里 import 到的是同一个 sys.modules 单例，补丁一样生效），不起真实网络
请求，不 mock inapp_browser 以外的任何东西。
"""

import json
import sys
import unittest
import urllib.request
from pathlib import Path
from unittest import mock

APP = Path(__file__).resolve().parents[1] / "app"
if str(APP) not in sys.path:
    sys.path.insert(0, str(APP))
import inapp_browser as ib  # noqa: E402


class FakeResponse:
    """opener.open(...) 的假响应：支持 with 语句，read() 返回固定 bytes。"""

    def __init__(self, body=b"{}"):
        self.body = body

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def read(self):
        return self.body


class FakeOpener:
    """build_opener(*handlers) 的假返回值：记录 open() 被调用时的参数。"""

    def __init__(self, response):
        self.response = response
        self.calls = []

    def open(self, request, timeout=None):
        self.calls.append({"request": request, "timeout": timeout})
        return self.response


class FetchExitIpTest(unittest.TestCase):
    def _call(self, proxy_port=0, timeout=8.0, body=b'{"ip": "1.2.3.4"}'):
        opener = FakeOpener(FakeResponse(body))
        captured = {}

        def fake_build_opener(*handlers):
            captured["handlers"] = handlers
            return opener

        with mock.patch.object(urllib.request, "build_opener", fake_build_opener):
            result = ib.fetch_exit_ip(proxy_port, timeout)
        return result, opener, captured

    # ── proxy_port 真假值与 ProxyHandler ──
    def test_falsy_proxy_port_builds_opener_with_no_proxy_handler(self):
        for proxy_port in (0, None, ""):
            with self.subTest(proxy_port=proxy_port):
                _, _, captured = self._call(proxy_port=proxy_port)
                self.assertEqual(captured["handlers"], ())

    def test_truthy_proxy_port_adds_a_single_proxy_handler_pointed_at_loopback(self):
        _, _, captured = self._call(proxy_port=1080)
        handlers = captured["handlers"]
        self.assertEqual(len(handlers), 1)
        self.assertIsInstance(handlers[0], urllib.request.ProxyHandler)
        self.assertEqual(handlers[0].proxies.get("http"), "http://127.0.0.1:1080")
        self.assertEqual(handlers[0].proxies.get("https"), "http://127.0.0.1:1080")

    def test_truthy_but_zero_valued_string_port_still_adds_a_handler_with_port_zero(self):
        # "0" 是非空字符串，if proxy_port 判真；但拼地址用 int("0") == 0，这两处用的不是同一个值。
        _, _, captured = self._call(proxy_port="0")
        handlers = captured["handlers"]
        self.assertEqual(len(handlers), 1)
        self.assertEqual(handlers[0].proxies.get("http"), "http://127.0.0.1:0")

    def test_non_numeric_proxy_port_string_raises_value_error(self):
        with self.assertRaises(ValueError):
            self._call(proxy_port="abc")

    def test_float_proxy_port_is_truncated_by_int(self):
        _, _, captured = self._call(proxy_port=1080.9)
        self.assertEqual(captured["handlers"][0].proxies.get("http"), "http://127.0.0.1:1080")

    # ── 请求构造：URL、头、timeout ──
    def test_request_uses_fixed_ip_check_url_and_user_agent(self):
        _, opener, _ = self._call()
        request = opener.calls[0]["request"]
        self.assertEqual(request.full_url, ib.IP_CHECK_URL)
        self.assertEqual(request.get_header("User-agent"), "Mozilla/5.0 PinkieBrowser")

    def test_default_timeout_is_eight_seconds_when_not_specified(self):
        opener = FakeOpener(FakeResponse(b'{"ip": "1.2.3.4"}'))
        with mock.patch.object(urllib.request, "build_opener", lambda *h: opener):
            ib.fetch_exit_ip(0)
        self.assertEqual(opener.calls[0]["timeout"], 8.0)

    def test_custom_timeout_is_passed_through_unchanged(self):
        _, opener, _ = self._call(timeout=2.5)
        self.assertEqual(opener.calls[0]["timeout"], 2.5)

    # ── 响应体解析 ──
    def test_empty_response_body_falls_back_to_empty_json_and_all_fields_blank(self):
        result, _, _ = self._call(body=b"")
        self.assertEqual(result, {"ip": "", "country": "", "region": "", "city": "", "isp": ""})

    def test_missing_fields_default_to_empty_strings(self):
        result, _, _ = self._call(body=b'{"ip": "9.9.9.9"}')
        self.assertEqual(result, {"ip": "9.9.9.9", "country": "", "region": "", "city": "", "isp": ""})

    def test_isp_prefers_organization_over_isp_field(self):
        body = json.dumps({"organization": "Org Co", "isp": "Isp Co"}).encode()
        result, _, _ = self._call(body=body)
        self.assertEqual(result["isp"], "Org Co")

    def test_isp_falls_back_to_isp_field_when_organization_absent(self):
        body = json.dumps({"isp": "Isp Co"}).encode()
        result, _, _ = self._call(body=body)
        self.assertEqual(result["isp"], "Isp Co")

    def test_isp_blank_when_neither_organization_nor_isp_present(self):
        result, _, _ = self._call(body=b'{"ip": "9.9.9.9"}')
        self.assertEqual(result["isp"], "")

    def test_organization_empty_string_falls_back_to_isp(self):
        # data.get("organization") 取到空串是 falsy，"or" 继续落到 isp。
        body = json.dumps({"organization": "", "isp": "Isp Co"}).encode()
        result, _, _ = self._call(body=body)
        self.assertEqual(result["isp"], "Isp Co")

    def test_all_fields_round_trip_with_non_ascii_values(self):
        body = json.dumps({"ip": "1.1.1.1", "country": "日本", "region": "东京", "city": "涉谷",
                            "organization": "测试运营商"}, ensure_ascii=False).encode("utf-8")
        result, _, _ = self._call(body=body)
        self.assertEqual(result, {"ip": "1.1.1.1", "country": "日本", "region": "东京", "city": "涉谷",
                                   "isp": "测试运营商"})


if __name__ == "__main__":
    unittest.main()
