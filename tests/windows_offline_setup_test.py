"""Offline setup tests: local synthetic ZIP; never launch an installed application."""
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch
import zipfile

HERE = Path(__file__).resolve().parents[1] / "installer/windows"
spec = importlib.util.spec_from_file_location("build_setup", HERE / "build_setup.py")
builder = importlib.util.module_from_spec(spec)
spec.loader.exec_module(builder)


class OfflineSetup(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.path = self.root / "portable.zip"
        self.name = "super-pinkie-windows-1.2.3-portable.zip"

    def package(self, extra=(), **changes):
        info = dict(channel="release", guard=True, version="1.2.3", commit="a" * 40)
        info.update(changes)
        with zipfile.ZipFile(self.path, "w", zipfile.ZIP_DEFLATED) as z:
            z.writestr(builder.PREFIX + "_internal/build-info.json", json.dumps(info))
            z.writestr(builder.PREFIX + "超級碧琪.exe", b"dummy" * 40000)
            for name in extra:
                item = zipfile.ZipInfo(builder.PREFIX + name)
                item.filename = item.orig_filename  # emit raw backslashes even on Windows
                z.writestr(item, b"more")
        asset = dict(size=self.path.stat().st_size, sha256=builder.digest(self.path))
        return dict(version="1.2.3", commit="a" * 40, assets={self.name: asset})

    def test_size_and_digest_are_required(self):
        manifest = self.package()
        version, size, longest, sha = builder.inspect_zip(self.path, manifest)
        self.assertEqual(version, "1.2.3")
        self.assertGreater(size, 200000)
        self.assertEqual(longest, len("_internal/build-info.json"))
        self.assertEqual(sha, builder.digest(self.path))
        for k, v in (("size", 1), ("sha256", "a" * 64)):
            manifest = self.package()
            manifest["assets"][self.name][k] = v
            with self.assertRaises(ValueError):
                builder.inspect_zip(self.path, manifest)

    def test_requires_asset_signature_not_only_version(self):
        manifest = self.package()
        saved = self.root / "latest.json"
        saved.write_text(json.dumps(manifest))
        with patch.object(subprocess, "run", side_effect=subprocess.CalledProcessError(1, "node")) as run:
            with self.assertRaises(subprocess.CalledProcessError):
                builder.verify_release(self.path, saved)
            self.assertTrue(run.call_args.kwargs["check"])
            self.assertEqual(run.call_args.args[0][-4:], ["--asset", self.name, "--sha256", builder.digest(self.path)])

    def test_must_match_release(self):
        for change in (dict(channel="dev"), dict(version="1.2.2"), dict(commit="f" * 40), dict(guard=False)):
            with self.subTest(change=change), self.assertRaises(ValueError):
                builder.inspect_zip(self.path, self.package(**change))

    def test_rejects_windows_path_aliases_and_traversal(self):
        for name in ("../out", "_internal/../out", "_internal/CON.txt", "_internal/dir\\bad",
                     "_internal/BUILD-info.json", "_internal/ads:stream", "_internal/name. ", "Uninstall.exe"):
            with self.subTest(name=name), self.assertRaises(ValueError):
                builder.inspect_zip(self.path, self.package([name]))

    @unittest.skipUnless(os.name == "nt", "requires Windows WPF")
    def test_isolated_windows_wizard_and_rollback(self):
        manifest = self.package(["_internal/中文/test.txt"])
        args = ["build_setup", "--portable", str(self.path), "--manifest", str(self.root / "latest.json"),
                "--out", str(self.root), "--test-build"]
        (self.root / "latest.json").write_text(json.dumps(manifest))
        with patch.object(sys, "argv", args), patch.object(builder, "verify_release",
                                                          return_value=builder.inspect_zip(self.path, manifest)):
            builder.main()
        # Use a temp directory containing Hangul (unrepresentable in both CP1252 and CP936)
        # so any ANSI shortcut API regression fails on every Windows locale.
        unicode_temp = self.root / "setup-한국어"
        unicode_temp.mkdir()
        subprocess.run([str(self.root / "test-installer.exe")], check=True, timeout=60,
                       env=dict(os.environ, TEMP=str(unicode_temp), TMP=str(unicode_temp)))


if __name__ == "__main__":
    unittest.main()
