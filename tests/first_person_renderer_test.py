import importlib.util
import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
PLUGIN = ROOT / "services" / "first-person-renderer"

spec = importlib.util.spec_from_file_location("first_person_setup", PLUGIN / "setup.py")
setup = importlib.util.module_from_spec(spec)
spec.loader.exec_module(setup)


class FirstPersonRendererTests(unittest.TestCase):
    def test_plugin_only_rewrites_outbound_reply_text(self):
        source = (PLUGIN / "index.mjs").read_text(encoding="utf-8")
        self.assertIn('id: "pinkie-first-person-renderer"', source)
        self.assertIn('"message_sending"', source)
        self.assertIn('"reply_payload_sending"', source)
        self.assertIn("function renderFirstPerson", source)
        self.assertIn("out += '碧琪'", source)
        self.assertNotIn("before_prompt_build", source)

    def test_installer_copies_plugin_and_registers_it(self):
        with tempfile.TemporaryDirectory() as temporary:
            home = Path(temporary)
            config = home / ".openclaw" / "openclaw.json"
            config.parent.mkdir(parents=True)
            config.write_text(json.dumps({"plugins": {}}, ensure_ascii=False), encoding="utf-8")

            self.assertTrue(setup.install(home))
            installed = json.loads(config.read_text(encoding="utf-8"))
            entry = installed["plugins"]["entries"][setup.PLUGIN_ID]
            self.assertTrue(entry["enabled"])
            target = home / ".openclaw" / "extensions" / setup.PLUGIN_ID
            for name in setup.FILES:
                self.assertEqual((target / name).read_bytes(), (PLUGIN / name).read_bytes())
            self.assertIn(str(target), installed["plugins"]["load"]["paths"])

    def _guarded_stat(self, blocked, real_stat):
        # Reproduces the real-world shape of the bug: Test-Path/Get-Item on the
        # directory itself succeeds (it is a perfectly ordinary directory),
        # but enumerating or reading its *entries* fails with EPERM/EACCES
        # (os.listdir / Get-Acl both refused on the stale leftover directory).
        # Only block stat on children, never on `blocked` itself.
        def guarded(path_self, *args, **kwargs):
            if path_self != blocked and blocked in path_self.parents:
                raise PermissionError(13, "Access is denied", str(path_self))
            return real_stat(path_self, *args, **kwargs)
        return guarded

    def test_installer_quarantines_unreadable_leftover_and_reinstalls(self):
        # Before the fix: install() let is_file()/read_bytes() on the broken
        # directory raise OSError straight out of install(), aborting the
        # whole startup/upgrade pass instead of just this one plugin.
        with tempfile.TemporaryDirectory() as temporary:
            home = Path(temporary)
            config = home / ".openclaw" / "openclaw.json"
            config.parent.mkdir(parents=True)
            config.write_text(json.dumps({"plugins": {}}, ensure_ascii=False), encoding="utf-8")
            target = home / ".openclaw" / "extensions" / setup.PLUGIN_ID
            target.mkdir(parents=True)
            (target / "index.mjs").write_text("stale", encoding="utf-8")

            real_stat = Path.stat
            with mock.patch.object(Path, "stat", self._guarded_stat(target, real_stat)):
                self.assertTrue(setup.install(home))

            # The directory is clear of the unreadable leftover and holds a
            # fresh, matching copy of the plugin.
            for name in setup.FILES:
                self.assertEqual((target / name).read_bytes(), (PLUGIN / name).read_bytes())
            installed = json.loads(config.read_text(encoding="utf-8"))
            self.assertTrue(installed["plugins"]["entries"][setup.PLUGIN_ID]["enabled"])
            self.assertIn(str(target), installed["plugins"]["load"]["paths"])

    def test_installer_drops_stale_allow_entry_when_quarantine_also_fails(self):
        with tempfile.TemporaryDirectory() as temporary:
            home = Path(temporary)
            target = home / ".openclaw" / "extensions" / setup.PLUGIN_ID
            config = home / ".openclaw" / "openclaw.json"
            config.parent.mkdir(parents=True)
            config.write_text(json.dumps({
                "plugins": {
                    "allow": [setup.PLUGIN_ID],
                    "entries": {setup.PLUGIN_ID: {"enabled": True}},
                    "load": {"paths": [str(target)]},
                },
            }, ensure_ascii=False), encoding="utf-8")
            target.mkdir(parents=True)
            (target / "index.mjs").write_text("stale", encoding="utf-8")

            real_stat = Path.stat
            real_replace = os.replace

            def guarded_replace(src, dst, *args, **kwargs):
                if str(src) == str(target):
                    raise PermissionError(13, "Access is denied", str(src))
                return real_replace(src, dst, *args, **kwargs)

            with mock.patch.object(Path, "stat", self._guarded_stat(target, real_stat)), \
                 mock.patch("os.replace", guarded_replace):
                changed = setup.install(home)

            self.assertTrue(changed)
            installed = json.loads(config.read_text(encoding="utf-8"))
            self.assertNotIn(setup.PLUGIN_ID, installed["plugins"]["allow"])
            self.assertFalse(installed["plugins"]["entries"][setup.PLUGIN_ID]["enabled"])
            self.assertNotIn(str(target), installed["plugins"]["load"]["paths"])
            # Never touched the directory itself — no user data was deleted.
            self.assertTrue(target.is_dir())
            self.assertEqual((target / "index.mjs").read_text(encoding="utf-8"), "stale")


if __name__ == "__main__":
    unittest.main()
