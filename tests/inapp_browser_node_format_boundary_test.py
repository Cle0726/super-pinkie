"""app/inapp_browser.py 的 node_region / region_matches / endpoint_environment_value / format_bytes 纯函数边界单测（B152）。

补现有测试没覆盖的部分：
inapp_browser_scope_test.py 的 AgentNodeControlTest 已用真订阅节点走过 node_region 的旗、英文词、两字码整词路径，
但没测过：①旗和文本提示同时命中时旗优先（旗循环在前），②两个不同地区的提示词同时出现时
按 REGION_HINTS 列表顺序取靠前那个，③完全无匹配时回空串。region_matches 没测过 wanted 为空字符串急返 True、
只通过地区别名匹配（英文 wanted 对中文 region）两个方向、以及 region 为空时仅靠名字子串匹配。
endpoint_environment_value 一行函数什么都没测过，补 Windows 反斜杠路径、中文路径在 ensure_ascii=False 下是否原样保留、
与 json.loads 能否往返。format_bytes 没测过单位过渡的整数/一位小数分界（1023 B vs 1024 整好跳到 KB）、
四舍五入在单位判定前发生导致显示「1024 KB」这类边界、TB 封顶后超大数值不再继续除、以及负数输入不报错。

都是纯函数，不起 BrowserManager、不起浏览器进程、不连网，不 mock 任何东西。
"""

import json
import sys
import unittest
from pathlib import Path

APP = Path(__file__).resolve().parents[1] / "app"
sys.path.insert(0, str(APP))
import inapp_browser  # noqa: E402


class NodeRegionPriorityTest(unittest.TestCase):
    def test_empty_or_falsy_name_has_no_region(self):
        self.assertEqual(inapp_browser.node_region(""), "")
        self.assertEqual(inapp_browser.node_region(None), "")

    def test_flag_wins_over_a_conflicting_text_hint(self):
        # 旗循环在文字提示前面，即使名字里其他国家的英文词也在，旗说了算。
        self.assertEqual(inapp_browser.node_region("🇯🇵 Seoul Office 01"), "日本")

    def test_first_matching_hint_in_list_order_wins_when_two_regions_both_match(self):
        # 日本在 REGION_HINTS 里排在韩国前面，两个地名都在时谁先谁得。
        self.assertEqual(inapp_browser.node_region("Tokyo Seoul Relay"), "日本")

    def test_two_letter_code_must_be_a_whole_word_not_a_substring(self):
        # "aus" 是一个整词，里面嵌了 "au" 但不等于 "au" 这个两字码。
        self.assertEqual(inapp_browser.node_region("aus-node-03"), "")
        # 整词就算。
        self.assertEqual(inapp_browser.node_region("AU 03"), "澳大利亚")

    def test_completely_unmatched_name_returns_empty_string(self):
        self.assertEqual(inapp_browser.node_region("Relay Node Nine"), "")


class RegionMatchesDirectionTest(unittest.TestCase):
    def test_blank_wanted_matches_anything(self):
        self.assertTrue(inapp_browser.region_matches("🇯🇵 Osaka 02", ""))
        self.assertTrue(inapp_browser.region_matches("Relay Node Nine", "   "))

    def test_wanted_matches_through_the_region_alias_either_direction(self):
        name = "🇯🇵 Osaka 02"  # region() 结果是中文「日本」
        # wanted 是 region 的字符子集（wanted in region.lower()）。
        self.assertTrue(inapp_browser.region_matches(name, "日"))
        # region 是 wanted 的字符子集（region.lower() in wanted）。
        self.assertTrue(inapp_browser.region_matches(name, "亚洲日本节点"))
        # 既不在名字里也和地区没交集，不匹配。
        self.assertFalse(inapp_browser.region_matches(name, "韩国"))

    def test_when_region_is_empty_only_the_raw_name_substring_counts(self):
        # "Relay Node Nine" 没命中任何提示词，region() == ""，请求指名字序号的话只能靠原名字子串。
        self.assertTrue(inapp_browser.region_matches("Relay Node Nine", "node nine"))
        self.assertFalse(inapp_browser.region_matches("Relay Node Nine", "日本"))

    def test_matching_is_case_insensitive_on_the_raw_name(self):
        self.assertTrue(inapp_browser.region_matches("US-PLUS-03", "us-plus"))


class EndpointEnvironmentValueTest(unittest.TestCase):
    def test_round_trips_through_json_with_version_and_path(self):
        endpoint_file = Path("/tmp/pinkie-inapp-browser/endpoint.json")
        value = inapp_browser.endpoint_environment_value(endpoint_file)
        parsed = json.loads(value)
        self.assertEqual(parsed, {"v": 1, "endpointFile": str(endpoint_file)})

    def test_windows_backslashes_and_non_ascii_survive_unescaped(self):
        endpoint_file = Path("C:/Users/测试/pinkie/endpoint.json")
        value = inapp_browser.endpoint_environment_value(endpoint_file)
        # ensure_ascii=False：中文字符字面在 JSON 文本中出现，不被转义成 \uXXXX。
        self.assertIn("测试", value)
        self.assertNotIn("\\u", value)
        parsed = json.loads(value)
        self.assertEqual(parsed["endpointFile"], str(endpoint_file))
        self.assertEqual(parsed["v"], 1)


class FormatBytesBoundaryTest(unittest.TestCase):
    def test_bytes_and_kilobytes_show_whole_numbers_with_no_decimal(self):
        self.assertEqual(inapp_browser.format_bytes(0), "0 B")
        self.assertEqual(inapp_browser.format_bytes(1023), "1023 B")

    def test_exactly_1024_crosses_into_kilobytes(self):
        # 1024 < 1024 为假，所以不在 B 展示，进入 KB 单位。
        self.assertEqual(inapp_browser.format_bytes(1024), "1 KB")

    def test_rounding_can_display_1024_kb_instead_of_bumping_to_megabytes(self):
        # 1048575 / 1024 = 1023.999...，判定单位时用的是未四舍五入的值（< 1024 为真），
        # 但显示时 "{:.0f}" 四舍五入成 1024，故意保留这个看似进位却没跳到 MB 的边界。
        self.assertEqual(inapp_browser.format_bytes(1024 * 1024 - 1), "1024 KB")

    def test_megabytes_and_gigabytes_show_one_decimal_place(self):
        self.assertEqual(inapp_browser.format_bytes(1024 * 1024), "1.0 MB")
        self.assertEqual(inapp_browser.format_bytes(1024 * 1024 * 1024 * 2), "2.0 GB")

    def test_huge_values_cap_at_terabytes_and_do_not_divide_further(self):
        huge = 1024 ** 5  # 比 1 PB 还大，循环在 unit == "TB" 强制 return，不再除。
        result = inapp_browser.format_bytes(huge)
        self.assertTrue(result.endswith(" TB"))
        self.assertNotIn("PB", result)

    def test_negative_input_does_not_raise(self):
        self.assertEqual(inapp_browser.format_bytes(-5), "-5 B")


if __name__ == "__main__":
    unittest.main()
