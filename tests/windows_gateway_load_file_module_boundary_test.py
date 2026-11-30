"""B165: boundary coverage for app.windows_gateway.load_file_module.

Loads only real, tiny, temporary .py files -- no real window, network, or
registry access. Verifies normal loading, the two documented failure paths
(missing path / broken source), that two differently-pathed modules of the
same name don't clobber each other, and that paths with spaces and
non-ASCII characters still load.
"""
import os
import tempfile
import textwrap
import unittest

from app import windows_gateway as gateway


class LoadFileModuleBoundaryTest(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self.dir = self._tmp.name

    def _write(self, relname, source):
        path = os.path.join(self.dir, relname)
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "w", encoding="utf-8") as fh:
            fh.write(textwrap.dedent(source))
        return path

    def test_a_normal_small_module_loads_and_runs(self):
        path = self._write("good.py", "VALUE = 41 + 1\n")
        module = gateway.load_file_module("good_mod", path)
        self.assertEqual(42, module.VALUE)

    def test_a_missing_path_raises_runtime_error(self):
        # A nonexistent path with no recognized importer suffix (no .py)
        # makes spec_from_file_location itself return None -- the
        # documented `if not spec or not spec.loader` branch.
        missing = os.path.join(self.dir, "does-not-exist-no-suffix")
        with self.assertRaises(RuntimeError):
            gateway.load_file_module("ghost_mod", missing)

    def test_a_missing_py_path_fails_at_exec_not_at_spec(self):
        # With a .py suffix, spec_from_file_location succeeds (it doesn't
        # check existence) and the failure instead surfaces from
        # exec_module as a plain FileNotFoundError, not a RuntimeError.
        missing_py = os.path.join(self.dir, "ghost.py")
        with self.assertRaises(FileNotFoundError):
            gateway.load_file_module("ghost_py_mod", missing_py)

    def test_a_syntax_error_is_raised_unchanged_from_exec_module(self):
        path = self._write("broken.py", "def broken(:\n    pass\n")
        with self.assertRaises(SyntaxError):
            gateway.load_file_module("broken_mod", path)

    def test_a_runtime_error_in_module_body_is_raised_unchanged(self):
        path = self._write("boom.py", "raise ValueError('boom')\n")
        with self.assertRaises(ValueError):
            gateway.load_file_module("boom_mod", path)

    def test_same_module_name_two_paths_do_not_clobber_each_other(self):
        path_a = self._write("variant_a/mod.py", "VALUE = 'a'\n")
        path_b = self._write("variant_b/mod.py", "VALUE = 'b'\n")
        module_a = gateway.load_file_module("dup_name", path_a)
        module_b = gateway.load_file_module("dup_name", path_b)
        self.assertEqual("a", module_a.VALUE)
        self.assertEqual("b", module_b.VALUE)

    def test_a_path_with_spaces_and_non_ascii_still_loads(self):
        path = self._write(
            "测试 folder with space/módule.py",
            "VALUE = 'ok'\n",
        )
        module = gateway.load_file_module("unicode_space_mod", path)
        self.assertEqual("ok", module.VALUE)


if __name__ == "__main__":
    unittest.main()
