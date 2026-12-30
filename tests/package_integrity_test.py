"""Windows 正式包由 exe 自己核对：换掉、删掉、多塞可执行文件都拦，正常包和读得慢的电脑不误拦。"""
import base64
import json
import os
from pathlib import Path
import subprocess
import shutil
import sys
import tempfile
import threading
import time
import unittest
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT / "app") not in sys.path:
    sys.path.insert(0, str(ROOT / "app"))

import package_integrity as pi  # noqa: E402
from release_guard import GuardBlocked, blocked_payload  # noqa: E402
from windows_update_guard import format_guard_alert  # noqa: E402

KERNEL = "_internal/runtime/node_modules/openclaw/"
FILES = ("Pinkie.exe", "_internal/python312.dll", "_internal/VERSION", "_internal/runtime/bin/node.exe",
         "_internal/installer/guard/guard.mjs", "_internal/personas/chat/AGENTS.md", "_internal/services/tts/server.py",
         KERNEL + "openclaw.mjs", KERNEL + "package.json", KERNEL + "dist/entry.js", KERNEL + "dist/control-ui/index.html",
         KERNEL + "node_modules/ws/index.js", "_internal/ui/assets/picture.png")
SIGN = """
import crypto from 'node:crypto'; import fs from 'node:fs'; import path from 'node:path';
const [dir] = process.argv.slice(1); const {privateKey, publicKey} = crypto.generateKeyPairSync('ed25519');
fs.writeFileSync(path.join(dir, 'key.pem'), privateKey.export({type: 'pkcs8', format: 'pem'}));
process.stdout.write(publicKey.export({type: 'spki', format: 'der'}).toString('base64'));
"""


class PackageIntegrityTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.temporary = tempfile.TemporaryDirectory(prefix="pinkie-package-")
        cls.addClassCleanup(cls.temporary.cleanup)
        cls.base = Path(cls.temporary.name)
        cls.node = shutil.which("node")
        cls.key = subprocess.run([cls.node, "--input-type=module", "-e", SIGN, str(cls.base)], check=True,
                                 capture_output=True, text=True).stdout.strip()
        cls.official = cls.base / "official"
        for rel in FILES:
            path = cls.official / rel
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(f"official {rel}\n", encoding="utf-8")
        cls.sign(cls.official, "c" * 40)

    @classmethod
    def sign(cls, package, commit):
        pi.write_manifest(package, commit)
        subprocess.run([cls.node, str(ROOT / "installer/guard/guard.mjs"), "sign-package", str(package / "_internal"),
                        str(cls.base / "key.pem")], check=True)

    def setUp(self):
        temporary = tempfile.TemporaryDirectory(prefix="pinkie-package-copy-")
        self.addCleanup(temporary.cleanup)
        self.package = Path(temporary.name) / "碧琪 App"
        shutil.copytree(self.official, self.package)

    def check(self):
        return pi.PackageCheck(self.package, commit="c" * 40, key=self.key, retry_wait=0.001)

    def full(self):
        check = self.check()
        check.quick()
        check.kernel()
        check.rest()

    def swap(self, rel):
        path = self.package / rel
        data = bytearray(path.read_bytes())
        data[0] ^= 1
        path.write_bytes(data)  # 大小不变，只能靠哈希发现

    def test_untouched_package_and_things_the_user_leaves_beside_it_open(self):
        for rel in ("我的笔记.txt", "tool.exe", "_internal/personas/.gitignore", "_internal/Thumbs.db", "_internal/services/tts/__pycache__/server.cpython-312.pyc",
                    "_internal/guard-manifest.json"):
            path = self.package / rel
            path.parent.mkdir(exist_ok=True)
            path.write_text("x", encoding="utf-8")
        self.swap("_internal/ui/assets/picture.png")
        self.full()

    def test_every_file_that_runs_before_the_gateway_is_caught_before_it(self):
        for rel in ("_internal/python312.dll", "_internal/runtime/bin/node.exe", "_internal/installer/guard/guard.mjs", "Pinkie.exe",
                    "_internal/personas/chat/AGENTS.md", "_internal/services/tts/server.py", KERNEL + "openclaw.mjs"):
            with self.subTest(rel):
                self.swap(rel)
                with self.assertRaises(pi.PackageChanged):
                    self.check().quick()
                self.swap(rel)
        self.check().quick()

    def test_kernel_and_dependencies_with_the_same_size_are_caught_later(self):
        for rel, step in ((KERNEL + "dist/entry.js", "kernel"), (KERNEL + "node_modules/ws/index.js", "rest"),
                          (KERNEL + "dist/control-ui/index.html", "rest")):
            with self.subTest(rel):
                self.swap(rel)
                check = self.check()
                check.quick()
                with self.assertRaises(pi.PackageChanged):
                    getattr(check, step)()
                self.swap(rel)

    def test_missing_resized_or_added_files_are_caught_at_once(self):
        changes = [lambda: (self.package / KERNEL / "node_modules/ws/index.js").unlink(),
                   lambda: (self.package / KERNEL / "dist/entry.js").write_text("longer than the official one " * 9, encoding="utf-8")]
        for rel in ("version.dll", "_internal/extra.pyd", KERNEL + "node_modules/ws/node_modules/evil/index.js", KERNEL + ".env",
                    "_internal/no-bytecode/server.pyc", "_internal/personas/chat/BOOTSTRAP.md"):
            def add(rel=rel):
                path = self.package / rel
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text("x", encoding="utf-8")
            changes.append(add)
        for number, change in enumerate(changes):
            with self.subTest(number):
                shutil.rmtree(self.package)
                shutil.copytree(self.official, self.package)
                change()
                with self.assertRaises(pi.PackageChanged):
                    self.check().quick()

    def test_manifest_must_be_signed_and_belong_to_this_version(self):
        manifest = self.package / pi.MANIFEST
        body = json.loads(manifest.read_text(encoding="utf-8"))
        self.swap("_internal/runtime/bin/node.exe")
        body["files"]["_internal/runtime/bin/node.exe"][1] = pi._sha(self.package / "_internal/runtime/bin/node.exe")
        manifest.write_text(json.dumps(body), encoding="utf-8")
        with self.assertRaises(pi.PackageChanged):
            self.check().quick()
        self.sign(self.package, "d" * 40)  # 签名是真的，但属于别的版本
        with self.assertRaises(pi.PackageChanged):
            self.check().quick()
        (self.package / pi.SIGNATURE).unlink()
        with self.assertRaises(pi.PackageChanged):
            self.check().quick()

    @unittest.skipUnless(os.name == "nt", "junctions are a Windows feature")
    def test_folder_replaced_by_a_junction_is_caught(self):
        folder = self.package / KERNEL / "node_modules/ws"
        elsewhere = self.package.parent / "elsewhere"
        folder.rename(elsewhere)
        subprocess.run(["cmd", "/c", "mklink", "/J", str(folder), str(elsewhere)], check=True, capture_output=True)
        try:
            with self.assertRaises(pi.PackageChanged):
                self.check().quick()
        finally:
            os.rmdir(folder)

    def test_busy_file_is_retried_and_never_called_changed(self):
        real, busy = pi._sha, {"left": 2}

        def sometimes(path):
            if path.endswith("node.exe") and busy["left"]:
                busy["left"] -= 1
                raise PermissionError("scanning")
            return real(path)
        with mock.patch.object(pi, "_sha", sometimes):
            self.check().quick()
            busy["left"] = 99
            with self.assertRaises(pi.PackageUnreadable) as caught:
                self.check().quick()
        title, body, _, leaves = format_guard_alert(blocked_payload(caught.exception))
        self.assertTrue(leaves)
        self.assertNotIn("改动", title + body)

    def test_signature_matches_rfc8032_and_rejects_changes(self):
        public = base64.b64encode(bytes.fromhex("3d4017c3e843895a92b70aa74d1b7ebc9c982ccf2ec4968cc0cd55f12af4660c")).decode()
        signature = bytes.fromhex("92a009a9f0d4cab8720e820b5f642540a2b27b5416503f8fb3762223ebdb69da"
                                  "085ac1e43e15996e458f3613d0f11d8c387b2eaeb4302aeeb00d291612bb0c00")
        self.assertTrue(pi.verify_signature(b"\x72", base64.b64encode(signature), public))
        self.assertFalse(pi.verify_signature(b"\x73", base64.b64encode(signature), public))
        self.assertFalse(pi.verify_signature(b"\x72", base64.b64encode(signature[:32] + bytes(32)), public))
        self.assertFalse(pi.verify_signature(b"\x72", b"not base64", public))

    def test_startup_waits_for_the_kernel_check_but_not_forever(self):
        failures, stop = [], threading.Event()
        self.addCleanup(stop.set)
        startup = pi.StartupCheck(self.check(), failures.append, rest_delay=60)
        startup.before()
        startup.start(stop)
        self.assertTrue(startup.wait_kernel())
        self.swap(KERNEL + "dist/entry.js")
        startup = pi.StartupCheck(self.check(), failures.append)
        startup.before()
        startup.start(stop)
        self.assertFalse(startup.wait_kernel())
        self.assertEqual(len(failures), 1)
        slow = pi.StartupCheck(mock.Mock(kernel=lambda _stop: time.sleep(5)), failures.append)
        slow.kernel_wait = 0.05
        slow.start(stop)
        self.assertTrue(slow.wait_kernel())

    def test_early_check_keeps_the_same_two_gates(self):
        failures, stop = [], threading.Event()
        self.addCleanup(stop.set)
        startup = pi.StartupCheck(self.check(), failures.append, rest_delay=60).begin()
        startup.before()
        startup.start(stop)
        self.assertTrue(startup.wait_kernel())
        self.assertEqual(failures, [])
        self.swap(KERNEL + "dist/entry.js")
        startup = pi.StartupCheck(self.check(), failures.append).begin()
        startup.before()
        self.assertEqual(failures, [])  # 起好服务前不弹窗
        startup.start(stop)
        self.assertFalse(startup.wait_kernel())
        self.assertEqual(len(failures), 1)
        self.swap("_internal/runtime/bin/node.exe")
        with self.assertRaises(pi.PackageChanged):
            pi.StartupCheck(self.check(), failures.append).begin().before()

    def test_change_made_while_running_closes_the_app(self):
        closed, stop = threading.Event(), threading.Event()
        self.addCleanup(stop.set)
        startup = pi.StartupCheck(self.check(), lambda _error: closed.set(), rest_delay=0.05, repeat=0.05)
        startup.before()
        startup.start(stop)
        self.assertTrue(startup.wait_kernel())
        self.swap(KERNEL + "node_modules/ws/index.js")
        self.assertTrue(closed.wait(20))

    def test_outside_settings_cannot_point_the_app_elsewhere(self):
        environment = {"OPENCLAW_ROOT": "x", "openclaw_state_dir": "x", "NODE_OPTIONS": "--require evil.js", "UR_PROMPTS_DIR": "x",
                       "PINKIE_OPENCLAW_ENTRY": "x", "NODE_EXTRA_CA_CERTS": "company.pem", "HTTPS_PROXY": "p", "PATH": "p"}
        child = dict(environment)
        pi.clean_environment(environment)
        self.assertEqual(environment, {"NODE_EXTRA_CA_CERTS": "company.pem", "HTTPS_PROXY": "p", "PATH": "p"})
        pi.clean_environment(child, runtime="R")
        self.assertEqual(Path(child["PINKIE_OPENCLAW_ENTRY"]), Path("R/node_modules/openclaw/openclaw.mjs"))

    def test_notices(self):
        for error, words in ((pi.PackageChanged("x"), "不能继续使用"), (GuardBlocked(incomplete=True), "先不打开"),
                             (GuardBlocked(nonOfficial=True), "不能继续使用")):
            title, body, critical, leaves = format_guard_alert(blocked_payload(error))
            self.assertTrue(critical and leaves)
            self.assertIn(words, title)
            self.assertIn("cle0726.cv", body)


if __name__ == "__main__":
    unittest.main()
