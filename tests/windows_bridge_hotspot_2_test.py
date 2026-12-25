"""app/windows_bridge.py 热点复发测试第二批（B150，续 B128）。

windows_bridge_hotspot_test.py 已锁 NativeBridge.prepare_update / check_for_updates /
open_logs 的行为；windows_desktop_test.py 的 RunNotifyBridgeTests 已锁 run_notify_fields
正常截断与 None 输入的默认值；windows_native_parity_test.py 的 MaterialDescribeTests
已锁 _describe_material 对文本/PNG/缺失文件的正常路径。

这里补三个函数还没被锁住的损坏/边界输入分支：
- _image_dimensions 对 JPEG/GIF/BMP 的解析（以前只测过 PNG），以及截断头部直接调用时会报错
  而不是静静返回空值。
- _describe_material 对损坏/截断图像头、超限 PDF、超限文本、无末尾换行符文本、空文件
  这应走的分支：都应该吸收授外/被尺寸上限挡掉、而不是报错或给出错误值。
- run_notify_fields 对非 dict 载荷（list/str/int）以及 dict 内非字符串、真值字段的容忍。

全部 mock I/O：只在 tempfile 临时目录里造假文件，不起窗口、不起真实解码器、不连真网关。
"""
import os
from pathlib import Path
import struct
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from app.windows_desktop import _describe_material, _image_dimensions, run_notify_fields  # noqa: E402


class _TempFileCase(unittest.TestCase):
    def _make(self, name, data):
        tmp = tempfile.TemporaryDirectory(prefix="pinkie-bridge-hotspot2-")
        self.addCleanup(tmp.cleanup)
        path = Path(tmp.name) / name
        path.write_bytes(data)
        return path


class ImageDimensionsRealFormatsTests(_TempFileCase):
    """_image_dimensions: only PNG was ever exercised; JPEG/GIF/BMP headers are
    parsed by completely separate branches that had no coverage at all."""

    def test_jpeg_dimensions_come_from_the_sof_segment(self):
        # SOI, then a single SOF0 marker whose 5-byte payload is
        # precision + height(2) + width(2), matching the real JPEG layout.
        data = (
            b"\xff\xd8"
            b"\xff\xc0" + b"\x00\x07" + b"\x08" + struct.pack(">HH", 100, 200)
        )
        path = self._make("shot.jpg", data)

        info = _image_dimensions(path, ".jpg")

        self.assertEqual({"width": 200, "height": 100}, info)

    def test_gif_dimensions_come_from_the_logical_screen_descriptor(self):
        data = b"GIF89a" + struct.pack("<HH", 64, 48)
        path = self._make("shot.gif", data)

        info = _image_dimensions(path, ".gif")

        self.assertEqual({"width": 64, "height": 48}, info)

    def test_bmp_height_is_made_positive_for_a_top_down_bitmap(self):
        # A negative height in the BITMAPINFOHEADER means the rows are stored
        # top-down; callers only ever want a positive pixel count.
        header = b"BM" + b"\x00" * 16 + struct.pack("<ii", 10, -20)
        path = self._make("shot.bmp", header)

        info = _image_dimensions(path, ".bmp")

        self.assertEqual({"width": 10, "height": 20}, info)

    def test_an_unrecognized_header_returns_nothing_not_an_error(self):
        path = self._make("shot.gif", b"not-a-real-gif-header")

        info = _image_dimensions(path, ".gif")

        self.assertEqual({}, info)

    def test_a_truncated_png_header_raises_when_called_directly(self):
        # Only 10 bytes after the 8-byte PNG magic: struct.unpack needs 24.
        # _image_dimensions itself does not swallow this; the caller does.
        path = self._make("broken.png", b"\x89PNG\r\n\x1a\n\x00\x00")

        with self.assertRaises(struct.error):
            _image_dimensions(path, ".png")


class DescribeMaterialDamagedImageTests(_TempFileCase):
    """_describe_material: info.update(_image_dimensions(...)) is wrapped in a
    bare except Exception: pass specifically so a damaged image header
    degrades the material card instead of failing it."""

    def test_a_truncated_png_is_reported_without_dimensions(self):
        path = self._make("broken.png", b"\x89PNG\r\n\x1a\n\x00\x00")

        info = _describe_material(path)

        self.assertTrue(info["ok"])
        self.assertNotIn("width", info)
        self.assertNotIn("height", info)

    def test_a_gif_with_no_real_header_is_reported_without_dimensions(self):
        path = self._make("broken.gif", b"garbage")

        info = _describe_material(path)

        self.assertTrue(info["ok"])
        self.assertNotIn("width", info)
        self.assertNotIn("height", info)


class DescribeMaterialPdfPageCountTests(_TempFileCase):
    """_describe_material: the /Type /Page scan for PDFs had no coverage at
    all — neither the happy count, the zero-match case, nor the 64 MB cap."""

    def test_page_count_counts_page_not_pages(self):
        data = (
            b"%PDF-1.4\n"
            b"1 0 obj << /Type /Page >> endobj\n"
            b"2 0 obj << /Type /Page >> endobj\n"
            b"3 0 obj << /Type /Pages /Kids [] >> endobj\n"
            b"%%EOF"
        )
        path = self._make("doc.pdf", data)

        info = _describe_material(path)

        self.assertEqual(2, info["pages"])

    def test_no_page_objects_means_no_pages_key(self):
        path = self._make("doc.pdf", b"%PDF-1.4\nno page objects here\n%%EOF")

        info = _describe_material(path)

        self.assertNotIn("pages", info)

    def test_a_pdf_over_64mb_is_never_read_for_a_page_count(self):
        # The pattern is physically present right at the start of the file;
        # if the size cap were ever removed this would start reporting
        # pages=1 again.
        path = self._make("huge.pdf", b"/Type /Page ")
        os.truncate(str(path), 65 * 1024 * 1024)

        info = _describe_material(path)

        self.assertNotIn("pages", info)


class DescribeMaterialTextLineCountTests(_TempFileCase):
    """_describe_material: the text line-count branch was only ever checked
    against a real file that ends with a trailing newline."""

    def test_an_empty_file_has_zero_lines(self):
        path = self._make("empty.txt", b"")

        info = _describe_material(path)

        self.assertEqual(0, info["lines"])

    def test_a_file_without_a_trailing_newline_still_counts_its_last_line(self):
        path = self._make("partial.txt", b"a\nb\nc")

        info = _describe_material(path)

        self.assertEqual(3, info["lines"])

    def test_a_text_file_over_8mb_is_never_read_for_a_line_count(self):
        path = self._make("huge.txt", b"a\nb\nc\n")
        os.truncate(str(path), 9 * 1024 * 1024)

        info = _describe_material(path)

        self.assertNotIn("lines", info)


class RunNotifyFieldsDamagedPayloadTests(unittest.TestCase):
    """run_notify_fields: only a dict payload and None were ever exercised;
    the isinstance(payload, dict) guard and the str(... or "") coercions on
    non-string field values had no test of their own."""

    def test_a_non_dict_payload_falls_back_to_all_defaults(self):
        for payload in (["title"], "not a dict", 42):
            with self.subTest(payload=payload):
                self.assertEqual(("Super Pinkie", "", ""), run_notify_fields(payload))

    def test_non_string_field_values_are_stringified_not_rejected(self):
        title, body, session_key = run_notify_fields(
            {"title": 123, "body": None, "sessionKey": [1, 2]}
        )

        self.assertEqual("123", title)
        self.assertEqual("", body)
        self.assertEqual("[1, 2]", session_key)


if __name__ == "__main__":
    unittest.main()
