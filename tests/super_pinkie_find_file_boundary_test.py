"""app/super_pinkie.py 的 find_file / find_ai_transport_file 纯函数边界单测（B180）。

两个函数只被安装/修补流程（ensure_prompts、patch_ai_file 等）间接调用，
tests/*.py 全仓 grep 两个函数名 0 直接命中，从未直接传入临时目录验证这两个
文件名匹配函数自己的前缀/后缀/排除/排序规则。

  - find_file：目录不存在时 os.path.isdir 短路直接返回 None，不报异常；
    目录是一个文件（不是目录）时同理返回 None；目录存在但无匹配项返回
    None；多个同时满足 prefix+suffix 的文件时返回 os.listdir 遍历顺序中
    的第一个（锁住现状，不保证按名字排序）；只满足 prefix 不满足 suffix
    的文件不算匹配；单个匹配项原样返回完整路径。
  - find_ai_transport_file：目录不存在时同理返回 None；候选名需同时以
    "openai-completions-" 开头、以 ".mjs" 结尾，且不含 "-stream-"/
    "-compat-" 才算合格；空目录返回 None；多个合格候选时取
    sorted(os.listdir(...)) 排序后的第一个（与 find_file 不同，这个函数
    显式排序，不依赖遍历顺序）；"-stream-"/"-compat-" 命中的候选被排除，
    即使同时满足前后缀。

用 tempfile.TemporaryDirectory 建真实临时目录放测试文件，不碰用户目录、
不连网。
"""

import os
import sys
import tempfile
import unittest
from pathlib import Path

APP = Path(__file__).resolve().parents[1] / "app"
sys.path.insert(0, str(APP))
import super_pinkie as m  # noqa: E402


class FindFileTest(unittest.TestCase):
    def test_nonexistent_directory_returns_none_without_raising(self):
        self.assertIsNone(m.find_file("Z:/this/path/does/not/exist", "foo", ".txt"))

    def test_a_file_path_instead_of_a_directory_returns_none(self):
        with tempfile.NamedTemporaryFile(delete=False) as f:
            path = f.name
        try:
            self.assertIsNone(m.find_file(path, "x", ".txt"))
        finally:
            os.remove(path)

    def test_existing_directory_with_no_match_returns_none(self):
        with tempfile.TemporaryDirectory() as d:
            open(os.path.join(d, "bar.txt"), "w").close()
            self.assertIsNone(m.find_file(d, "foo", ".txt"))

    def test_prefix_match_without_the_required_suffix_does_not_count(self):
        with tempfile.TemporaryDirectory() as d:
            open(os.path.join(d, "foo-only-prefix.log"), "w").close()
            self.assertIsNone(m.find_file(d, "foo", ".txt"))

    def test_a_single_matching_file_is_returned_as_a_full_path(self):
        with tempfile.TemporaryDirectory() as d:
            open(os.path.join(d, "foobar.txt"), "w").close()
            self.assertEqual(m.find_file(d, "foo", ".txt"),
                              os.path.join(d, "foobar.txt"))

    def test_multiple_matches_return_listdir_order_not_sorted_order(self):
        # find_file iterates os.listdir(directory) directly -- it makes no
        # sorting guarantee, unlike find_ai_transport_file below. Lock that
        # current behavior by picking the first name os.listdir yields.
        with tempfile.TemporaryDirectory() as d:
            open(os.path.join(d, "foo2.txt"), "w").close()
            open(os.path.join(d, "foo1.txt"), "w").close()
            names = os.listdir(d)
            expected = os.path.join(d, names[0])
            self.assertEqual(m.find_file(d, "foo", ".txt"), expected)


class FindAiTransportFileTest(unittest.TestCase):
    def test_nonexistent_directory_returns_none_without_raising(self):
        self.assertIsNone(m.find_ai_transport_file("Z:/this/path/does/not/exist"))

    def test_empty_directory_returns_none(self):
        with tempfile.TemporaryDirectory() as d:
            self.assertIsNone(m.find_ai_transport_file(d))

    def test_stream_and_compat_variants_are_excluded_even_with_right_prefix_suffix(self):
        with tempfile.TemporaryDirectory() as d:
            open(os.path.join(d, "openai-completions-stream-x.mjs"), "w").close()
            open(os.path.join(d, "openai-completions-compat-y.mjs"), "w").close()
            self.assertIsNone(m.find_ai_transport_file(d))

    def test_a_qualifying_candidate_must_match_both_prefix_and_suffix(self):
        with tempfile.TemporaryDirectory() as d:
            open(os.path.join(d, "openai-completions-only-prefix.js"), "w").close()
            open(os.path.join(d, "wrong-prefix-completions-z.mjs"), "w").close()
            self.assertIsNone(m.find_ai_transport_file(d))
            open(os.path.join(d, "openai-completions-z.mjs"), "w").close()
            self.assertEqual(m.find_ai_transport_file(d),
                              os.path.join(d, "openai-completions-z.mjs"))

    def test_multiple_qualifying_candidates_pick_the_sorted_first(self):
        # Unlike find_file, this function explicitly sorts os.listdir(...)
        # first, so the result does not depend on filesystem iteration order.
        with tempfile.TemporaryDirectory() as d:
            for name in ("openai-completions-z.mjs", "openai-completions-a.mjs",
                         "openai-completions-stream-m.mjs", "openai-completions-compat-n.mjs"):
                open(os.path.join(d, name), "w").close()
            self.assertEqual(m.find_ai_transport_file(d),
                              os.path.join(d, "openai-completions-a.mjs"))


if __name__ == "__main__":
    unittest.main()
