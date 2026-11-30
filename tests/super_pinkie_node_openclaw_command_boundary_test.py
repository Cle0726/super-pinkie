"""Boundary tests for app/super_pinkie.py's `node_command` and
`openclaw_command`.

Both are only called indirectly by process-launch code; a full-text grep of
`tests/*.py` for either function name has zero direct hits. Their shared
dependency `bundled_runtime_root` has already been mocked out wholesale by
two existing tests (so its own file/exists checks are exercised elsewhere),
but neither command-building function has ever been driven directly with
that mock to pin its own argument-assembly truth table: which binary path
it picks when a bundled runtime is/isn't present, how it falls back to the
system `node` on PATH, how extra positional arguments (including
non-string ones) get folded in, and what a zero-argument call returns.

Pure functions: `bundled_runtime_root` is mocked out everywhere here, so
nothing touches the real filesystem, installs node, or starts a process.
"""
import sys
from pathlib import Path
from unittest import mock
import unittest

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from app import super_pinkie  # noqa: E402


FAKE_RUNTIME = Path("/fake/runtime/root")


class NodeCommandNoBundledRuntimeTest(unittest.TestCase):
    """When `bundled_runtime_root()` returns None, `node_command` falls
    back to whatever `shutil.which("node")` finds on PATH, or the bare
    string "node" if PATH lookup itself comes up empty."""

    def test_uses_system_node_found_on_path(self):
        # `which`'s result is run through `Path(...)` before being
        # stringified, so the expected value must go through the same
        # normalization to stay OS-agnostic (Windows turns "/" into "\\").
        which_result = "/usr/bin/node"
        with mock.patch.object(super_pinkie, "bundled_runtime_root", return_value=None), \
                mock.patch.object(super_pinkie.shutil, "which", return_value=which_result):
            self.assertEqual(super_pinkie.node_command(), [str(Path(which_result))])

    def test_falls_back_to_bare_node_when_which_finds_nothing(self):
        with mock.patch.object(super_pinkie, "bundled_runtime_root", return_value=None), \
                mock.patch.object(super_pinkie.shutil, "which", return_value=None):
            self.assertEqual(super_pinkie.node_command(), ["node"])


class NodeCommandBundledRuntimeTest(unittest.TestCase):
    """When a bundled runtime root is returned, `node_command` uses its
    `bin/node.exe` instead of ever consulting `shutil.which`."""

    def test_uses_bundled_node_exe_path(self):
        with mock.patch.object(super_pinkie, "bundled_runtime_root", return_value=FAKE_RUNTIME), \
                mock.patch.object(super_pinkie.shutil, "which") as which_mock:
            result = super_pinkie.node_command()
            which_mock.assert_not_called()
        self.assertEqual(result, [str(FAKE_RUNTIME / "bin/node.exe")])


class NodeCommandArgumentFoldingTest(unittest.TestCase):
    """Extra positional arguments -- of any type -- are appended after the
    binary path, each coerced through `str()`; zero arguments leaves a
    single-element list."""

    def test_zero_arguments_returns_only_binary(self):
        with mock.patch.object(super_pinkie, "bundled_runtime_root", return_value=None), \
                mock.patch.object(super_pinkie.shutil, "which", return_value="node"):
            self.assertEqual(super_pinkie.node_command(), ["node"])

    def test_non_string_arguments_are_stringified(self):
        with mock.patch.object(super_pinkie, "bundled_runtime_root", return_value=None), \
                mock.patch.object(super_pinkie.shutil, "which", return_value="node"):
            result = super_pinkie.node_command(1, Path("script.js"), True, None)
        self.assertEqual(result, ["node", "1", "script.js", "True", "None"])

    def test_string_arguments_with_spaces_and_non_ascii_pass_through_whole(self):
        with mock.patch.object(super_pinkie, "bundled_runtime_root", return_value=None), \
                mock.patch.object(super_pinkie.shutil, "which", return_value="node"):
            result = super_pinkie.node_command("hello world", "中文 参数")
        # Not escaped and not split on whitespace -- each stays one list element.
        self.assertEqual(result, ["node", "hello world", "中文 参数"])


class OpenclawCommandNoBundledRuntimeTest(unittest.TestCase):
    """When there's no bundled runtime, `openclaw_command` falls back to
    the bare `"openclaw"` command name (never consults `shutil.which`,
    unlike `node_command`)."""

    def test_falls_back_to_bare_openclaw(self):
        with mock.patch.object(super_pinkie, "bundled_runtime_root", return_value=None):
            self.assertEqual(super_pinkie.openclaw_command(), ["openclaw"])

    def test_extra_arguments_appended_and_stringified(self):
        with mock.patch.object(super_pinkie, "bundled_runtime_root", return_value=None):
            result = super_pinkie.openclaw_command("--version", 2)
        self.assertEqual(result, ["openclaw", "--version", "2"])


class OpenclawCommandBundledRuntimeTest(unittest.TestCase):
    """With a bundled runtime, `openclaw_command` builds a three-part
    (or more) invocation: the bundled node.exe, the openclaw.mjs entry
    point, then any extra arguments -- not the bare "openclaw" name."""

    def test_uses_bundled_node_and_openclaw_mjs(self):
        with mock.patch.object(super_pinkie, "bundled_runtime_root", return_value=FAKE_RUNTIME):
            result = super_pinkie.openclaw_command()
        self.assertEqual(
            result,
            [
                str(FAKE_RUNTIME / "bin/node.exe"),
                str(FAKE_RUNTIME / "node_modules/openclaw/openclaw.mjs"),
            ],
        )

    def test_extra_arguments_appended_after_entry_point(self):
        with mock.patch.object(super_pinkie, "bundled_runtime_root", return_value=FAKE_RUNTIME):
            result = super_pinkie.openclaw_command("doctor", 7, None)
        self.assertEqual(
            result,
            [
                str(FAKE_RUNTIME / "bin/node.exe"),
                str(FAKE_RUNTIME / "node_modules/openclaw/openclaw.mjs"),
                "doctor",
                "7",
                "None",
            ],
        )

    def test_non_ascii_and_whitespace_arguments_pass_through_whole(self):
        with mock.patch.object(super_pinkie, "bundled_runtime_root", return_value=FAKE_RUNTIME):
            result = super_pinkie.openclaw_command("中文 参数", "a b")
        self.assertEqual(
            result[2:],
            ["中文 参数", "a b"],
        )


if __name__ == "__main__":
    unittest.main()
