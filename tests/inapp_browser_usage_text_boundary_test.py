"""app/inapp_browser.py 的 usage_text 纯函数边界单测（B177）。

usage_text 目前只被两处订阅列表序列化间接调用，tests/*.py 全仓 grep 该函数名
0 直接命中；它依赖的 format_bytes 子函数已由 B152
（inapp_browser_node_format_boundary_test.py）单独锁定了单位换算的边界，
所以本文件把 format_bytes 当作已验证的黑盒，只锁 usage_text 自己的拼接逻辑：

  - info 为空字典时返回空字符串（没有 total 也没有 expire）。
  - 只有 total、没有 upload/download 键时，已用按 0+0 计算，不报错。
  - upload+download 求和后交给 format_bytes 做单位换算，取一个跨单位边界
    （1024 的整数倍）的例子确认求和与换算都生效，而不是各自独立显示。
  - 只有 expire、没有 total 时，只输出到期日期一段（用 time.localtime 本地
    时区格式化 %Y-%m-%d）；为避免跨时区 CI 机器产生不同日期，mock
    inapp_browser.time.localtime 固定返回已知的 struct_time。
  - total 与 expire 都有时，两段用 " · " 连接，顺序固定为已用段在前。
  - total 为 0（假值）时，整段「已用」被跳过而不是显示 "已用 0 B / 0 B"，
    即使 upload/download 非零。
  - expire 为 0（假值）时同理被跳过，即使 total 段仍然存在。

纯函数（format_bytes 无副作用），不连网、不读文件。
"""

import sys
import unittest
from pathlib import Path
from unittest import mock

APP = Path(__file__).resolve().parents[1] / "app"
sys.path.insert(0, str(APP))
import inapp_browser as m  # noqa: E402


class UsageTextTest(unittest.TestCase):
    def test_empty_info_returns_empty_string(self):
        self.assertEqual(m.usage_text({}), "")

    def test_total_only_treats_missing_upload_and_download_as_zero(self):
        self.assertEqual(m.usage_text({"total": 500}), "已用 0 B / 500 B")

    def test_upload_and_download_are_summed_before_unit_conversion(self):
        # 1024 + 1024 = 2048 bytes used, crossing the KB boundary as a sum,
        # not as two independently-converted parts.
        info = {"total": 4096, "upload": 1024, "download": 1024}
        self.assertEqual(m.usage_text(info), "已用 2 KB / 4 KB")

    def test_expire_only_outputs_just_the_due_date_segment(self):
        fixed = (2023, 11, 14, 0, 0, 0, 0, 0, 0)
        with mock.patch.object(m.time, "localtime", return_value=fixed) as local:
            result = m.usage_text({"expire": 1700000000})
        local.assert_called_once_with(1700000000)
        self.assertEqual(result, "到期 2023-11-14")

    def test_total_and_expire_are_joined_with_the_used_segment_first(self):
        fixed = (2023, 11, 14, 0, 0, 0, 0, 0, 0)
        with mock.patch.object(m.time, "localtime", return_value=fixed):
            result = m.usage_text({"total": 500, "upload": 100, "download": 0,
                                    "expire": 1700000000})
        self.assertEqual(result, "已用 100 B / 500 B · 到期 2023-11-14")

    def test_falsy_zero_total_skips_the_used_segment_even_with_nonzero_usage(self):
        self.assertEqual(m.usage_text({"total": 0, "upload": 999, "download": 999}), "")

    def test_falsy_zero_expire_skips_the_due_date_segment_even_with_a_total(self):
        self.assertEqual(m.usage_text({"total": 500, "upload": 100, "expire": 0}),
                          "已用 100 B / 500 B")


if __name__ == "__main__":
    unittest.main()
