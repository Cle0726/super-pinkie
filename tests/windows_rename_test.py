import json
import os
from pathlib import Path
import sys
import tempfile
import types
import unittest
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "app"))
import windows_rename  # noqa: E402


class RenameShortcutsTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.exe = self.root / "自定义 目录" / "超級碧琪.exe"
        self.desktop = self.root / "desktop"
        self.desktop.mkdir()

    def link(self, name, target=None, arguments=""):
        path = self.desktop / f"{name}.lnk"
        path.write_text(json.dumps([str(target or self.exe), arguments]), encoding="utf-8")
        return path

    def rename(self):
        return windows_rename.rename_shortcuts(
            self.exe, [self.desktop], lambda p: tuple(json.loads(Path(p).read_text(encoding="utf-8"))))

    def names(self):
        return sorted(p.stem for p in self.desktop.glob("*.lnk"))

    def test_an_unreadable_link_is_logged_without_any_path(self):
        self.link("超級碧琪")
        lines = []

        def broken(_):
            raise ModuleNotFoundError(f"No module named x in {self.root}")

        self.assertEqual(windows_rename.rename_shortcuts(self.exe, [self.desktop], broken, lines.append), 0)
        self.assertEqual(lines, ["shortcut 超級碧琪.lnk left as is: ModuleNotFoundError"])

    def test_old_names_become_one_new_shortcut(self):
        self.link("超级碧琪")
        self.link("超級碧琪.exe - 快捷方式")
        self.assertEqual(self.rename(), 2)
        self.assertEqual(self.names(), ["Super Pinkie"])
        self.assertEqual(self.rename(), 0)

    def test_other_installs_works_and_unrelated_links_are_left_alone(self):
        self.link("超級碧琪 备用", self.root / "other" / "超級碧琪.exe")
        self.link("超級碧琪 单词", arguments="--app-window x")
        self.link("碧琪")
        self.assertEqual(self.rename(), 0)
        self.assertEqual(len(self.names()), 3)

    def test_new_name_owned_by_another_install_is_not_overwritten(self):
        self.link("Super Pinkie", self.root / "other" / "超級碧琪.exe")
        self.link("超級碧琪")
        self.assertEqual(self.rename(), 0)
        self.assertEqual(self.names(), ["Super Pinkie", "超級碧琪"])


class PackagingTest(unittest.TestCase):
    def test_the_packaged_app_can_read_a_shortcut(self):
        # GetPath returns file times; pywin32 imports win32timezone for them at
        # run time, which PyInstaller cannot see.
        build = (Path(__file__).resolve().parents[1] / "build-win.ps1").read_text(encoding="utf-8-sig")
        self.assertIn('"--hidden-import", "win32timezone"', build)


class UserFoldersTest(unittest.TestCase):
    def test_a_folder_windows_cannot_name_is_skipped(self):
        def lookup(_, csidl, *__):
            if csidl == 1:
                raise OSError("path not found")
            return "menu"

        package = types.ModuleType("win32com.shell")
        package.shell = types.SimpleNamespace(SHGetFolderPath=lookup)
        package.shellcon = types.SimpleNamespace(CSIDL_DESKTOPDIRECTORY=1, CSIDL_PROGRAMS=2)
        with mock.patch.dict(sys.modules, {"win32com": types.ModuleType("win32com"), "win32com.shell": package}):
            self.assertEqual(windows_rename._user_folders(), [Path("menu")])


class DismissOldCardTest(unittest.TestCase):
    TOKEN = "a" * 32

    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.status = self.root / f"progress-{self.TOKEN}.json"

    def card(self, script, state):
        (self.root / f"progress-{self.TOKEN}.ps1").write_text(script, encoding="utf-8-sig")
        self.status.write_text(json.dumps({"state": state}), encoding="utf-8")

    def dismiss(self):
        return windows_rename.dismiss_old_progress_card(self.TOKEN, self.root, wait=1, poll=.01,
                                                        settle=0)

    def test_old_card_is_closed_after_the_replacer_says_done(self):
        self.card(windows_rename.OLD_TITLE_CHECK, "done")
        self.assertTrue(self.dismiss())
        self.assertEqual(json.loads(self.status.read_text(encoding="utf-8"))["state"], "problem")

    def test_new_card_failures_and_unfinished_updates_are_left_alone(self):
        for script, state in (("@('Super Pinkie')", "done"), (windows_rename.OLD_TITLE_CHECK, "failed"),
                              (windows_rename.OLD_TITLE_CHECK, "running")):
            self.card(script, state)
            self.assertFalse(self.dismiss())
            self.assertEqual(json.loads(self.status.read_text(encoding="utf-8"))["state"], state)


if __name__ == "__main__":
    unittest.main()
