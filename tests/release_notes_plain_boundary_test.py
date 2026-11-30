"""app/release_notes.py 的 _plain 纯函数边界单测（B178）。

_plain 只被 current_section 内部三处（摘要项、detail 首行、detail 续行）间接调用，
tests/*.py 全仓 grep 该函数名 0 命中。现有 release_notes_test.py 只用完整发布说明
样本走 parse/export 这些公开函数，从未单独传参验证这个文本清洗函数自己的转换规则，
边界场景零覆盖。实现是三步：先去掉所有 "**" 和 "`"（按字面字符串，不是正则，
所以是非成对删除），第二步用 \s+ 将连续空格/换行/Tab 压缩成单个空格，最后
.strip() 裁剪首尾。

  - 连续多个空格/换行/Tab 混合被压缩成单个空格。
  - "**粗体**" 标记被去除但文字保留；奇数个 "**" 或多段不成对的 "**" 仍按字面全部去除，
    不要求成对。
  - "`代码`" 反引号被去除但内容保留。
  - 首尾空白被裁剪。
  - 两种标记相邻或嵌套（如 **`x`**）叠加去除，与单一标记结果一样干净。
  - 非字符串输入（int、bool、None）经 str() 强转仍可处理不报错。
  - 空字符串和全是空格的字符串都返回空字符串。

纯函数，不连网、不读文件。
"""

import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "app"))
import release_notes as m  # noqa: E402


class PlainTest(unittest.TestCase):
    def test_mixed_whitespace_runs_collapse_to_a_single_space(self):
        self.assertEqual(m._plain("a\n\nb\tc   d"), "a b c d")

    def test_bold_markers_are_stripped_but_the_text_survives(self):
        self.assertEqual(m._plain("**bold**"), "bold")

    def test_an_odd_number_of_bold_markers_still_strips_every_occurrence(self):
        # Literal "**" removal, not a regex pair match -- an unmatched or
        # repeated marker is still removed character-for-character.
        self.assertEqual(m._plain("**a**b**c**"), "abc")

    def test_backtick_code_markers_are_stripped_but_content_survives(self):
        self.assertEqual(m._plain("`code`"), "code")

    def test_leading_and_trailing_whitespace_is_trimmed(self):
        self.assertEqual(m._plain("  leading and trailing  "), "leading and trailing")

    def test_adjacent_and_nested_markers_both_get_removed(self):
        self.assertEqual(m._plain("**`both`**"), "both")
        self.assertEqual(m._plain("`**nested**`"), "nested")

    def test_non_string_input_is_coerced_through_str_without_raising(self):
        self.assertEqual(m._plain(123), "123")
        self.assertEqual(m._plain(True), "True")
        self.assertEqual(m._plain(None), "None")

    def test_empty_or_all_whitespace_string_returns_empty_string(self):
        self.assertEqual(m._plain(""), "")
        self.assertEqual(m._plain("   \t\n  "), "")


if __name__ == "__main__":
    unittest.main()
