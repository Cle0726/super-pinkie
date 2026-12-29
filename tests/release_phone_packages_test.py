"""Phone packages: version codes that only grow, a list phones can trust, nothing signed with another key, and
nothing that can hold the computer release back."""
import contextlib
import hashlib
import io
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import unittest
from unittest import mock
from zipfile import ZipFile

from tools.release import phone_packages, publish_ready
from tools.release.release_assets import local_assets

ROOT = Path(__file__).resolve().parents[1]
CERT = phone_packages.RELEASE_CERT
COMMIT = "c" * 40
VERSION = "2.5.60"
APK = f"super-pinkie-android-{VERSION}.apk"
IPA = f"super-pinkie-ios-{VERSION}.ipa"


def info(**changes):
    return {"signers": 1, "certs": [CERT], "package": "cv.cle0726.pinkie", "versionName": VERSION,
            "versionCode": phone_packages.version_code(VERSION), "debuggable": False, **changes}


def release_apk(path):
    return info()


def workflow(name):
    return (ROOT / ".github/workflows" / name).read_text(encoding="utf-8")


class PhonePackagesTest(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.phone = self.root / "phone"
        self.phone.mkdir()
        (self.phone / APK).write_bytes(b"signed android package")
        (self.phone / IPA).write_bytes(b"unsigned iphone package")

    def describe(self, inspect=release_apk):
        return phone_packages.describe(VERSION, COMMIT, self.phone, ["新的首页"], inspect)

    def verify(self, inspect=release_apk):
        return phone_packages.verify(self.phone, VERSION, inspect)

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
        files = self.verify()
        self.assertEqual(sorted(files), sorted(path.name for path in self.phone.iterdir()))
        self.assertEqual(len(files), 5)

    def test_an_iphone_only_release_is_fine(self):
        (self.phone / APK).unlink()
        self.assertNotIn("android", self.describe())
        self.assertEqual(len(self.verify()), 3)

    def test_only_a_release_build_signed_by_the_release_key_alone_is_listed(self):
        self.assertRegex(CERT, "^[0-9a-f]{64}$")
        for wrong, said in (
            (info(certs=["cd" * 32]), "release key"),
            (info(signers=2, certs=sorted([CERT, "cd" * 32])), "release key"),
            (info(signers=2), "release key"),
            (info(package="ai.openclaw.app"), "not cv.cle0726.pinkie"),
            (info(versionName="2.5.59"), "not 2.5.60"),
            (info(versionCode=1), "not 2.5.60"),
            (info(debuggable=True), "debug build"),
        ):
            with self.subTest(wrong=wrong), self.assertRaisesRegex(ValueError, said):
                self.describe(lambda path: wrong)
            self.describe()
            with self.subTest(wrong=wrong), self.assertRaisesRegex(ValueError, said):
                self.verify(lambda path: wrong)

    def test_a_changed_or_extra_file_is_refused(self):
        self.describe()
        (self.phone / "extra.apk").write_bytes(b"x")
        with self.assertRaisesRegex(ValueError, "exactly the listed files"):
            self.verify()
        (self.phone / "extra.apk").unlink()
        (self.phone / IPA).write_bytes(b"something else")
        with self.assertRaisesRegex(ValueError, "differs from its list"):
            self.verify()

    def test_the_package_is_read_with_the_android_tools(self):
        def tool(name, *args):
            if name == "apksigner":
                return f"Verifies\nNumber of signers: 1\nSigner #1 certificate SHA-256 digest: {CERT}\n"
            return (f"package: name='cv.cle0726.pinkie' versionCode='{phone_packages.version_code(VERSION)}' "
                    f"versionName='{VERSION}' platformBuildVersionName=''\nminSdkVersion:'31'\n")

        self.assertEqual(phone_packages.inspect_apk("x.apk", tool), info())
        debug = lambda name, *args: tool(name, *args) + ("application-debuggable\n" if name == "aapt2" else "")
        self.assertTrue(phone_packages.inspect_apk("x.apk", debug)["debuggable"])
        with self.assertRaisesRegex(ValueError, "could not read"):
            phone_packages.inspect_apk("x.apk", lambda name, *args: "")

    def test_signing_replaces_the_throwaway_signature_and_keeps_nothing_that_fails(self):
        source = self.root / "throwaway.apk"
        source.write_bytes(b"built with a throwaway key")
        out = self.root / "signed" / APK
        calls = []

        def tool(name, *args, cert=CERT):
            calls.append((name, args[0]))
            if name == "apksigner" and args[0] == "sign":
                Path(args[args.index("--out") + 1]).write_bytes(b"signed")
                self.assertIn("env:PINKIE_ANDROID_KEYSTORE_PASSWORD", args)
                return ""
            if name == "apksigner":
                return f"Number of signers: 1\nSigner #1 certificate SHA-256 digest: {cert}\n"
            return f"package: name='cv.cle0726.pinkie' versionCode='{info()['versionCode']}' versionName='{VERSION}'\n"

        phone_packages.sign_apk(VERSION, self.root / "key.p12", source, out, tool)
        self.assertEqual(out.read_bytes(), b"signed")
        self.assertEqual(calls[:2], [("zipalign", "-c"), ("apksigner", "sign")])
        out.unlink()
        with self.assertRaisesRegex(ValueError, "release key"):
            phone_packages.sign_apk(VERSION, self.root / "key.p12", source, out,
                                    lambda name, *args: tool(name, *args, cert="ef" * 32))
        self.assertFalse(out.exists(), "a package that failed the check is not left behind")

    def test_only_the_newest_main_run_of_this_commit_counts(self):
        def run(number, **changes):
            return {"id": number, "head_sha": COMMIT, "head_branch": "main", "event": "workflow_dispatch", **changes}

        runs = [run(1), run(3, head_sha="d" * 40), run(4, head_branch="feat/x"), run(5, event="pull_request"), run(2)]
        self.assertEqual(phone_packages.latest_run(runs, COMMIT)["id"], 2)
        self.assertIsNone(phone_packages.latest_run(runs[1:4], COMMIT))

    def test_the_artifact_must_come_from_that_run(self):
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

    def fetch(self, inspect=release_apk, run=None, artifact=None, archive=None, broken_api=False, status="completed"):
        """release.yml's fetch against a stand-in GitHub; returns (files, what it printed, the folder)."""
        self.describe()
        zipped = self.root / "artifact.zip"
        with ZipFile(zipped, "w") as package:
            for path in self.phone.iterdir():
                package.write(path, path.name)
        data = archive if archive is not None else zipped.read_bytes()
        runs = [{"id": 9, "head_sha": COMMIT, "head_branch": "main", "event": "workflow_dispatch", "status": status,
                 **(run or {})}]
        row = {"id": 5, "name": "phone-release", "expired": False, "digest": "sha256:" + phone_packages.digest(zipped),
               "workflow_run": {"id": 9, "head_sha": COMMIT, "head_branch": "main"}, **(artifact or {})}

        def api(path, repository):
            if broken_api:
                raise subprocess.CalledProcessError(1, "gh api")
            if path.startswith("actions/workflows/"):
                return json.dumps({"workflow_runs": runs}).encode()
            if path.endswith("/zip"):
                return data
            return json.dumps({"total_count": 1, "artifacts": [row]}).encode()

        folder = self.root / f"fetched-{len(list(self.root.iterdir()))}"
        said = io.StringIO()
        with contextlib.redirect_stdout(said):
            files = phone_packages.fetch("o/n", COMMIT, VERSION, folder, api, inspect)
        return files, said.getvalue(), folder

    def test_fetching_brings_the_verified_set(self):
        files, _, folder = self.fetch()
        self.assertEqual(sorted(files), sorted(path.name for path in folder.iterdir()))
        self.assertIn(APK, files)

    def test_anything_wrong_drops_every_phone_file_and_never_raises(self):
        cases = {
            "another key": {"inspect": lambda path: info(certs=["cd" * 32])},
            "a tool that is missing": {"inspect": mock.Mock(side_effect=OSError("no apksigner"))},
            "another run": {"artifact": {"workflow_run": {"id": 1, "head_sha": COMMIT, "head_branch": "main"}}},
            "another commit": {"artifact": {"workflow_run": {"id": 9, "head_sha": "d" * 40, "head_branch": "main"}}},
            "a changed archive": {"archive": b"not what was uploaded"},
            "an expired artifact": {"artifact": {"expired": True}},
            "GitHub not answering": {"broken_api": True},
            "a run still going": {"status": "in_progress"},
            "a run from a branch": {"run": {"head_branch": "feat/x"}},
        }
        for name, case in cases.items():
            with self.subTest(name):
                files, said, folder = self.fetch(**case)
                self.assertEqual(files, [])
                self.assertFalse(folder.exists())
                self.assertIn("::warning", said)

    def desktop(self):
        dist = self.root / "dist"
        dist.mkdir()
        latest = self.root / "latest.json"
        names = (f"super-pinkie-windows-{VERSION}.exe", f"super-pinkie-windows-{VERSION}-portable.zip",
                 f"SuperPinkie-Setup-{VERSION}-win64.zip")
        assets = {}
        for name in names:
            (dist / name).write_bytes(name.encode())
            assets[name] = {"size": len(name), "sha256": phone_packages.digest(dist / name)}
            if name.startswith("super-pinkie-windows-"):
                (dist / f"{name}.sha256").write_text(f"{assets[name]['sha256']}  {name}", encoding="ascii")
        latest.write_text(json.dumps({"version": VERSION, "commit": COMMIT, "assets": assets}), encoding="utf-8")
        return latest, lambda **phone: local_assets(f"v{VERSION}", COMMIT, dist, latest, platforms="windows", **phone)

    def test_the_upload_plan_carries_the_phone_files_without_touching_latest_json(self):
        self.describe()
        latest, plan = self.desktop()
        before = latest.read_bytes()
        with mock.patch.object(phone_packages, "inspect_apk", release_apk):
            both = plan(phone=self.phone)
        self.assertEqual(set(both) - set(plan()), {path.name for path in self.phone.iterdir()})
        self.assertIn("phone-latest.json", both)
        self.assertEqual(latest.read_bytes(), before)

    def test_a_phone_set_that_fails_its_check_is_left_out_of_the_upload_whole(self):
        self.describe()
        _, plan = self.desktop()
        said = io.StringIO()
        with mock.patch.object(phone_packages, "inspect_apk", lambda path: info(certs=["cd" * 32])), \
                contextlib.redirect_stderr(said):
            both = plan(phone=self.phone)
        self.assertEqual(both, plan())
        self.assertIn("::warning", said.getvalue())

    def test_readiness_says_which_phone_packages_go_out(self):
        status = publish_ready.phone_status
        done = {"id": 7, "status": "completed"}
        self.assertEqual(status(done, {"phone-release", "phone-android", "phone-ios"}), "手机包：安卓和苹果。")
        self.assertIn("安卓没打出来", status(done, {"phone-release", "phone-ios"}))
        self.assertIn("没有打出来", status(done, set()))
        self.assertIn("还在打", status({"id": 7, "status": "queued"}, set()))
        self.assertIn("还没有开始打", status(None, set()))
        with mock.patch.object(publish_ready, "gh", side_effect=subprocess.CalledProcessError(1, "gh")):
            self.assertIn("读不到", publish_ready.phone_line("repos/o/n", COMMIT))

    def jobs(self):
        phone = workflow("release-phone.yml")
        parts = re.split(r"(?m)^  ([a-z-]+):\n", phone.split("\njobs:\n", 1)[1])
        return phone, dict(zip(parts[1::2], parts[2::2]))

    def test_the_key_is_only_in_the_signing_job_of_a_main_only_workflow(self):
        phone, jobs = self.jobs()
        self.assertIn("on:\n  workflow_dispatch:\n\npermissions:", phone)
        for trigger in ("pull_request:", "push:", "schedule:"):
            self.assertNotIn(f"\n  {trigger}", phone)
        self.assertIn("if: github.ref == 'refs/heads/main'", jobs["source"])
        for name, body in jobs.items():
            self.assertEqual("secrets." in body, name == "android", name)
            self.assertEqual("environment: android-signing" in body, name == "android", name)
        for path in (ROOT / ".github/workflows").glob("*.yml"):
            if path.name != "release-phone.yml":
                self.assertNotIn("PINKIE_ANDROID_KEYSTORE", path.read_text(encoding="utf-8"), path.name)

    def test_the_signing_job_runs_nothing_of_the_app_and_only_pinned_actions(self):
        _, jobs = self.jobs()
        signing = jobs["android"]
        for forbidden in ("repository: Cle0726/cle-core", "gradlew", "actions/checkout", "setup-java"):
            self.assertNotIn(forbidden, signing)
        used = re.findall(r"uses: (\S+)", signing)
        self.assertTrue(used)
        for action in used:
            self.assertRegex(action, r"@[0-9a-f]{40}$")
        self.assertIn("phone_packages.py sign-apk", signing)
        # What Gradle signed with a key made on the spot never reaches the phone list.
        build = jobs["android-build"]
        self.assertIn("keytool -genkeypair", build)
        self.assertIn("name: throwaway-signed-apk", build)
        self.assertIn("pattern: phone-{android,ios}", jobs["bundle"])
        self.assertNotIn("throwaway", jobs["bundle"])

    def test_phones_never_hold_the_computer_release_back(self):
        self.assertNotIn("phone", workflow("release-candidate.yml"))
        prepare = workflow("release-prepare.yml")
        self.assertLess(prepare.index("release-candidate.yml -R"), prepare.index("release-phone.yml -R"))
        self.assertIn('release-phone.yml -R "$GITHUB_REPOSITORY" --ref main \\', prepare)


# The hosted runners carry the Android SDK; a Windows one names the tools differently and is skipped.
@unittest.skipUnless(os.environ.get("ANDROID_HOME") and shutil.which("keytool") and os.name != "nt",
                     "needs the Android build tools")
class RealAndroidToolsTest(unittest.TestCase):
    """The signing job's own steps on a real (empty) package, with keys made here standing in for both."""

    def test_resign_and_check_with_the_real_tools(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        root = Path(temporary.name)
        version = VERSION
        manifest = root / "AndroidManifest.xml"
        manifest.write_text(
            '<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="cv.cle0726.pinkie" '
            f'android:versionCode="{phone_packages.version_code(version)}" android:versionName="{version}">'
            '<uses-sdk android:minSdkVersion="31" android:targetSdkVersion="34"/>'
            '<application android:hasCode="false"/></manifest>', encoding="utf-8")
        platforms = Path(os.environ["ANDROID_HOME"]) / "platforms"
        android_jar = max(platforms.glob("*/android.jar"),
                          key=lambda path: [int(part) for part in re.findall(r"\d+", path.parent.name)])
        unaligned, unsigned, built = root / "unaligned.apk", root / "unsigned.apk", root / "built.apk"
        tool = phone_packages.run_tool
        tool("aapt2", "link", "-o", str(unaligned), "--manifest", str(manifest), "-I", str(android_jar))
        tool("zipalign", "-f", "-p", "4", str(unaligned), str(unsigned))

        def key(name):
            store = root / f"{name}.p12"
            subprocess.run(["keytool", "-genkeypair", "-keystore", str(store), "-storetype", "PKCS12",
                            "-storepass", "not-a-secret", "-keypass", "not-a-secret", "-alias", "pinkie",
                            "-keyalg", "RSA", "-keysize", "2048", "-validity", "2", "-dname", f"CN={name}"],
                           check=True, capture_output=True, timeout=120)
            certificate = subprocess.run(["keytool", "-exportcert", "-keystore", str(store), "-storepass",
                                          "not-a-secret", "-alias", "pinkie"],
                                         check=True, capture_output=True, timeout=120).stdout
            return store, hashlib.sha256(certificate).hexdigest()

        throwaway, _ = key("throwaway")
        release, release_cert = key("stand-in-release")
        tool("apksigner", "sign", "--ks", str(throwaway), "--ks-pass", "pass:not-a-secret", "--out", str(built),
             str(unsigned))
        out = root / "out" / APK
        with mock.patch.dict(os.environ, {phone_packages.PASSWORD_ENV: "not-a-secret"}):
            with mock.patch.object(phone_packages, "RELEASE_CERT", release_cert):
                phone_packages.sign_apk(version, release, built, out)
                self.assertEqual(phone_packages.inspect_apk(out), info(certs=[release_cert]))
            out.unlink()
            # Against the real pinned certificate this stand-in key is refused and nothing is left behind.
            with self.assertRaisesRegex(ValueError, "release key"):
                phone_packages.sign_apk(version, release, built, out)
        self.assertFalse(out.exists())


if __name__ == "__main__":
    unittest.main()
