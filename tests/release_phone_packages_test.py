"""Phone packages: version codes that only grow, a list phones can trust, and nothing signed with another key."""
import json
from pathlib import Path
import tempfile
import unittest
from zipfile import ZipFile

from tools.release import phone_packages, publish_ready
from tools.release.release_assets import local_assets

ROOT = Path(__file__).resolve().parents[1]
CERT = "ab" * 32
COMMIT = "c" * 40
VERSION = "2.5.60"


class PhonePackagesTest(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.phone = self.root / "phone"
        self.phone.mkdir()
        (self.phone / f"super-pinkie-android-{VERSION}.apk").write_bytes(b"signed android package")
        (self.phone / f"super-pinkie-ios-{VERSION}.ipa").write_bytes(b"unsigned iphone package")

    def describe(self, certs=(CERT,)):
        return phone_packages.describe(VERSION, COMMIT, self.phone, ["新的首页"], certs)

    def test_version_codes_only_grow_and_stay_above_the_builds_already_out(self):
        versions = ["2.5.59", "2.5.60", "2.6.0", "2.10.0", "3.0.0", "10.0.0"]
        codes = [phone_packages.version_code(version) for version in versions]
        self.assertEqual(codes, sorted(set(codes)))
        self.assertGreater(codes[0], 2026070101)
        self.assertLess(phone_packages.version_code("69.999.999"), 2_100_000_000)
        for bad in ("2.5", "v2.5.60", "70.0.0", "2.1000.0"):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                phone_packages.version_code(bad)

    def test_the_list_describes_exactly_the_packages_beside_it(self):
        manifest = self.describe()
        self.assertEqual(manifest["android"]["versionCode"], phone_packages.version_code(VERSION))
        self.assertEqual(manifest["android"]["certs"], [CERT])
        self.assertEqual(manifest["commit"], COMMIT)
        files = phone_packages.verify(self.phone, VERSION, CERT)
        self.assertEqual(sorted(files), sorted(path.name for path in self.phone.iterdir()))
        self.assertEqual(len(files), 5)

    def test_an_iphone_only_release_is_fine_but_an_android_package_needs_its_certificate(self):
        with self.assertRaisesRegex(ValueError, "signing certificate"):
            self.describe(certs=())
        (self.phone / f"super-pinkie-android-{VERSION}.apk").unlink()
        self.assertNotIn("android", self.describe(certs=()))
        self.assertEqual(len(phone_packages.verify(self.phone, VERSION)), 3)

    def test_another_key_a_changed_file_or_an_extra_file_is_refused(self):
        self.describe()
        for cert in ("cd" * 32, ""):
            with self.subTest(cert=cert), self.assertRaisesRegex(ValueError, "release key"):
                phone_packages.verify(self.phone, VERSION, cert)
        (self.phone / "extra.apk").write_bytes(b"x")
        with self.assertRaisesRegex(ValueError, "exactly the listed files"):
            phone_packages.verify(self.phone, VERSION, CERT)
        (self.phone / "extra.apk").unlink()
        (self.phone / f"super-pinkie-ios-{VERSION}.ipa").write_bytes(b"something else")
        with self.assertRaisesRegex(ValueError, "differs from its list"):
            phone_packages.verify(self.phone, VERSION, CERT)

    def test_the_artifact_must_come_from_the_same_candidate(self):
        row = {"id": 5, "name": "phone-release", "expired": False, "digest": "sha256:" + "0" * 64,
               "workflow_run": {"id": 9, "head_sha": COMMIT, "head_branch": "main"}}
        listed = lambda *rows: {"total_count": len(rows), "artifacts": list(rows)}
        self.assertEqual(phone_packages.pick_artifact(listed(row), 9, COMMIT), row)
        self.assertIsNone(phone_packages.pick_artifact(listed({"name": "windows-release"}), 9, COMMIT))
        for change in ({"expired": True}, {"digest": None},
                       {"workflow_run": {"id": 8, "head_sha": COMMIT, "head_branch": "main"}},
                       {"workflow_run": {"id": 9, "head_sha": "d" * 40, "head_branch": "main"}}):
            with self.subTest(change=change), self.assertRaisesRegex(ValueError, "does not come from"):
                phone_packages.pick_artifact(listed({**row, **change}), 9, COMMIT)
        with self.assertRaisesRegex(ValueError, "more than one"):
            phone_packages.pick_artifact(listed(row, row), 9, COMMIT)

    def test_unpacking_takes_only_the_known_flat_names(self):
        archive = self.root / "phone.zip"
        with ZipFile(archive, "w") as package:
            package.writestr("../escape.apk", b"x")
        with self.assertRaisesRegex(ValueError, "unexpected file"):
            phone_packages.unpack(archive, "sha256:" + phone_packages.digest(archive), self.root / "out", VERSION)
        self.assertFalse((self.root / "escape.apk").exists())
        with self.assertRaisesRegex(ValueError, "digest mismatch"):
            phone_packages.unpack(archive, "sha256:" + "0" * 64, self.root / "other", VERSION)

    def test_the_upload_plan_carries_the_phone_files_without_touching_latest_json(self):
        self.describe()
        dist = self.root / "dist"
        dist.mkdir()
        latest = self.root / "latest.json"
        names = (f"super-pinkie-full-{VERSION}.zip", f"super-pinkie-windows-{VERSION}.exe",
                 f"super-pinkie-windows-{VERSION}-portable.zip")
        assets = {}
        for name in names:
            (dist / name).write_bytes(name.encode())
            assets[name] = {"size": len(name), "sha256": phone_packages.digest(dist / name)}
            if "windows" in name:
                (dist / f"{name}.sha256").write_text(f"{assets[name]['sha256']}  {name}", encoding="ascii")
        latest.write_text(json.dumps({"version": VERSION, "commit": COMMIT, "assets": assets}), encoding="utf-8")
        before = latest.read_bytes()

        def plan(**phone):
            return local_assets(f"v{VERSION}", COMMIT, dist, latest, platforms="windows", **phone)

        desktop = plan()
        both = plan(phone=self.phone, phone_cert=CERT)
        self.assertEqual(set(both) - set(desktop), {path.name for path in self.phone.iterdir()})
        self.assertIn("phone-latest.json", both)
        self.assertEqual(latest.read_bytes(), before)
        with self.assertRaisesRegex(ValueError, "release key"):
            plan(phone=self.phone, phone_cert="cd" * 32)

    def test_readiness_says_which_phone_packages_go_out(self):
        status = publish_ready.phone_status
        self.assertIn("安卓和苹果", status({"phone-release", "phone-android", "phone-ios"}))
        self.assertIn("签名钥匙没配", status({"phone-release", "phone-ios"}))
        self.assertIn("这次没有", status({"windows-release"}))

    def test_the_candidate_builds_phones_beside_the_required_jobs_and_never_with_a_made_up_key(self):
        workflow = (ROOT / ".github/workflows/release-candidate.yml").read_text(encoding="utf-8")
        body = workflow.split("\n  phone-source:\n", 1)[1].split("\n  macos-release-package:\n", 1)[0]
        self.assertNotIn("keytool", body)
        self.assertIn("present=false", body)
        self.assertIn("PINKIE_ANDROID_CERT_SHA256", body)
        from tools.release.verified_candidate import REQUIRED_JOBS
        self.assertFalse({name for name in REQUIRED_JOBS if name.startswith("phone")})


if __name__ == "__main__":
    unittest.main()
