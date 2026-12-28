"""The phone packages that travel with a desktop release, and the list phones read to learn of them.

  python3 tools/release/phone_packages.py version-code 2.5.60
  python3 tools/release/phone_packages.py sign-apk --version 2.5.60 --keystore <p12> --in <apk> --out <apk>
  python3 tools/release/phone_packages.py manifest --version 2.5.60 --commit <cle-core sha> --dir <folder>
  python3 tools/release/phone_packages.py fetch --repository <owner/name> --commit <sha> --version 2.5.60 --dest <folder>

The list is phone-latest.json, a file of its own: the desktop latest.json is not touched.
Format and the version code rule: docs/PHONE-RELEASE.md.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[2]
MANIFEST = "phone-latest.json"
ARTIFACT = "phone-release"
WORKFLOW = "release-phone.yml"
# The certificate of the one Android release key (public). A package signed with anything else never goes out.
RELEASE_CERT = "BA:2D:43:82:17:90:1B:8E:FD:5D:FF:DD:8F:5E:F4:8D:AC:BB:61:DE:E3:C5:B8:5C:38:6C:F9:D9:64:E5:CD:0B".replace(":", "").lower()
APP_ID = "cv.cle0726.pinkie"
KEY_ALIAS = "pinkie"
# The keystore password comes in this environment variable, never on a command line.
PASSWORD_ENV = "PINKIE_ANDROID_KEYSTORE_PASSWORD"
# Above every code the phone app was built with before releases carried it (2026070101).
CODE_BASE = 2_030_000_000


def parts(version):
    match = re.fullmatch(r"(\d+)\.(\d+)\.(\d+)", str(version))
    if not match:
        raise ValueError(f"expected MAJOR.MINOR.PATCH, got {version!r}")
    return tuple(map(int, match.groups()))


def version_code(version):
    """Grows with the version and never repeats; Android refuses anything that does not grow."""
    major, minor, patch = parts(version)
    if major >= 70 or minor >= 1000 or patch >= 1000:
        raise ValueError(f"{version} does not fit in an Android version code")
    return CODE_BASE + major * 1_000_000 + minor * 1_000 + patch


def names(version):
    return {"android": f"super-pinkie-android-{version}.apk", "ios": f"super-pinkie-ios-{version}.ipa"}


def digest(path):
    with Path(path).open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def run_tool(name, *args):
    """One of the Android build tools of this machine; what it printed."""
    tools = Path(os.environ["ANDROID_HOME"]) / "build-tools"
    newest = max(tools.iterdir(), key=lambda path: tuple(int(part) for part in re.findall(r"\d+", path.name)))
    done = subprocess.run([str(newest / name), *args], capture_output=True, text=True, encoding="utf-8",
                          errors="replace", timeout=600)
    if done.returncode:
        raise ValueError(f"{name} failed: {(done.stderr or done.stdout)[-400:]}")
    return done.stdout


def inspect_apk(path, tool=None):
    """What the package itself says: who signed it, what it is, and whether it is a debug build."""
    tool = tool or run_tool
    signed = tool("apksigner", "verify", "--verbose", "--print-certs", str(path))
    badge = tool("aapt2", "dump", "badging", str(path))
    count = re.search(r"^Number of signers: (\d+)", signed, re.M)
    package = re.search(r"^package: name='([^']*)' versionCode='(\d+)' versionName='([^']*)'", badge, re.M)
    if not count or not package:
        raise ValueError("could not read the Android package")
    return {"signers": int(count[1]),
            "certs": sorted(set(re.findall(r"certificate SHA-256 digest: ([0-9a-f]{64})", signed))),
            "package": package[1], "versionCode": int(package[2]), "versionName": package[3],
            "debuggable": bool(re.search(r"^application-debuggable", badge, re.M))}


def check_release_apk(info, version):
    """Only a release build of this app and version, signed by the release key and nobody else, goes out."""
    if info["signers"] != 1 or info["certs"] != [RELEASE_CERT]:
        raise ValueError("the Android package is not signed with the release key alone")
    if info["package"] != APP_ID:
        raise ValueError(f"the Android package is {info['package']}, not {APP_ID}")
    if info["versionName"] != version or info["versionCode"] != version_code(version):
        raise ValueError(f"the Android package is {info['versionName']} ({info['versionCode']}), not {version}")
    if info["debuggable"]:
        raise ValueError("the Android package is a debug build")


def sign_apk(version, keystore, source, destination, tool=None):
    """Replace the throwaway signature of a built package with the release key's, then check the result."""
    tool = tool or run_tool
    source, destination = Path(source), Path(destination)
    tool("zipalign", "-c", "-p", "4", str(source))
    destination.parent.mkdir(parents=True, exist_ok=True)
    try:
        tool("apksigner", "sign", "--ks", str(keystore), "--ks-type", "pkcs12", "--ks-key-alias", KEY_ALIAS,
             "--ks-pass", f"env:{PASSWORD_ENV}", "--key-pass", f"env:{PASSWORD_ENV}",
             "--v4-signing-enabled", "false", "--out", str(destination), str(source))
        check_release_apk(inspect_apk(destination, tool), version)
    except BaseException:
        destination.unlink(missing_ok=True)
        raise


def notes_for(version, root=ROOT):
    """The phone's own notes when this version has them, otherwise the desktop ones."""
    sys.path.insert(0, str(root / "app"))
    import release_notes

    for path in (root / "tools/release/phone-release-notes.md", root / "desktop/windows/release-notes.md"):
        if not path.is_file():
            continue
        found = release_notes.parse(path.read_text(encoding="utf-8-sig"), version)
        # Without a section for this version the parser hands back the newest one; that is someone else's news.
        if found["version"] != version:
            continue
        lines = [line for line in [found["summary"], *found["details"]] if line]
        if lines:
            return [line[:120] for line in lines[:6]]
    return []


def describe(version, commit, folder, notes, inspect=None):
    """Write phone-latest.json and one .sha256 beside each package in [folder]."""
    folder = Path(folder)
    if not re.fullmatch(r"[0-9a-f]{40}", commit):
        raise ValueError("expected the cle-core commit the packages were built from")
    manifest = {"schema": 1, "version": version, "commit": commit, "notes": list(notes)}
    for kind, name in names(version).items():
        path = folder / name
        if not path.is_file():
            continue
        entry = {"file": name, "size": path.stat().st_size, "sha256": digest(path)}
        if kind == "android":
            # Read from the package itself, never taken on someone's word.
            info = (inspect or inspect_apk)(path)
            check_release_apk(info, version)
            entry = {"versionCode": version_code(version), **entry, "certs": info["certs"]}
        manifest[kind] = entry
        (folder / f"{name}.sha256").write_text(f"{entry['sha256']}  {name}\n", encoding="ascii", newline="\n")
    if "android" not in manifest and "ios" not in manifest:
        raise ValueError("no phone package to describe")
    (folder / MANIFEST).write_text(json.dumps(manifest, ensure_ascii=False, indent=1), encoding="utf-8")
    return manifest


def verify(folder, version, inspect=None):
    """The folder holds exactly what its own list says. Returns the file names."""
    folder = Path(folder)
    manifest = json.loads((folder / MANIFEST).read_text(encoding="utf-8"))
    if manifest.get("schema") != 1 or manifest.get("version") != version:
        raise ValueError("the phone list is not for this version")
    expected = [MANIFEST]
    for kind, name in names(version).items():
        entry = manifest.get(kind)
        if entry is None:
            continue
        path = folder / name
        if (entry.get("file") != name or not path.is_file() or path.stat().st_size != entry.get("size")
                or digest(path) != entry.get("sha256")):
            raise ValueError(f"phone package differs from its list: {name}")
        if (folder / f"{name}.sha256").read_text(encoding="ascii").strip() != f"{entry['sha256']}  {name}":
            raise ValueError(f"bad phone checksum: {name}.sha256")
        if kind == "android":
            info = (inspect or inspect_apk)(path)
            check_release_apk(info, version)
            if entry.get("versionCode") != version_code(version) or entry.get("certs") != info["certs"]:
                raise ValueError("the phone list does not describe this Android package")
        expected += [name, f"{name}.sha256"]
    if len(expected) == 1 or sorted(path.name for path in folder.iterdir()) != sorted(expected):
        raise ValueError("the phone folder does not hold exactly the listed files")
    return expected


def latest_run(runs, commit):
    """The newest phone run started on main for this commit, finished or not."""
    matching = [run for run in runs if run.get("head_sha") == commit and run.get("head_branch") == "main"
                and run.get("event") == "workflow_dispatch"]
    return max(matching, key=lambda run: run["id"], default=None)


def pick_artifact(artifacts, run_id, commit):
    """That run's phone artifact, or None when it built no phone packages."""
    rows = artifacts.get("artifacts")
    if not isinstance(rows, list) or artifacts.get("total_count") != len(rows):
        raise ValueError("incomplete candidate artifacts response")
    matches = [row for row in rows if row.get("name") == ARTIFACT]
    if not matches:
        return None
    if len(matches) != 1:
        raise ValueError("more than one phone artifact")
    row = matches[0]
    origin = row.get("workflow_run") or {}
    if (type(row.get("id")) is not int or row.get("expired") is not False
            or not re.fullmatch(r"sha256:[0-9a-f]{64}", str(row.get("digest")))
            or origin.get("id") != run_id or origin.get("head_sha") != commit or origin.get("head_branch") != "main"):
        raise ValueError("phone artifact does not come from this run of this commit")
    return row


def unpack(archive, expected_digest, destination, version):
    if "sha256:" + digest(archive) != expected_digest:
        raise ValueError("phone artifact digest mismatch")
    destination = Path(destination)
    destination.mkdir(parents=True, exist_ok=True)
    if any(destination.iterdir()):
        raise ValueError("expected an empty folder for the phone packages")
    allowed = {MANIFEST} | {name + extra for name in names(version).values() for extra in ("", ".sha256")}
    with ZipFile(archive) as package:
        for info in package.infolist():
            # Exact flat names only, so nothing can be written anywhere else.
            if info.filename not in allowed or (destination / info.filename).exists():
                raise ValueError(f"unexpected file in the phone artifact: {info.filename!r}")
            with package.open(info) as source, (destination / info.filename).open("xb") as target:
                while block := source.read(1024 * 1024):
                    target.write(block)


def github(path, repository):
    return subprocess.run(["gh", "api", f"repos/{repository}/{path}"], check=True, capture_output=True,
                          timeout=1200).stdout


def fetch(repository, commit, version, destination, api=github, inspect=None):
    """This commit's phone files into a new folder: every one verified, or none at all.

    It never raises. Whatever is wrong with the phone packages, the computer release goes on without them.
    """
    destination = Path(destination)
    if destination.exists():
        print(f"::warning title=不带手机包::目录 {destination} 已经存在，这次不带手机包。")
        return []
    try:
        listed = api(f"actions/workflows/{WORKFLOW}/runs?head_sha={commit}&per_page=30", repository)
        run = latest_run(json.loads(listed)["workflow_runs"], commit)
        row = None
        if run and run.get("status") == "completed":
            artifacts = api(f"actions/runs/{run['id']}/artifacts?per_page=100", repository)
            row = pick_artifact(json.loads(artifacts), run["id"], commit)
        if row is None:
            print("::warning title=不带手机包::这个提交还没有打好的手机包，这次发版只带电脑版。")
            return []
        with tempfile.TemporaryDirectory() as temporary:
            archive = Path(temporary) / "phone.zip"
            archive.write_bytes(api(f"actions/artifacts/{row['id']}/zip", repository))
            unpack(archive, row["digest"], destination, version)
        return verify(destination, version, inspect)
    except Exception as error:  # Anything at all drops the whole set; see the docstring.
        shutil.rmtree(destination, ignore_errors=True)
        reason = " ".join(str(error).split())[:300]
        print(f"::warning title=不带手机包::手机包没有通过核对，这次发版只带电脑版：{reason}")
        return []


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    commands = parser.add_subparsers(dest="action", required=True)
    commands.add_parser("version-code").add_argument("version")
    signing = commands.add_parser("sign-apk")
    signing.add_argument("--version", required=True)
    signing.add_argument("--keystore", type=Path, required=True)
    signing.add_argument("--in", dest="source", type=Path, required=True)
    signing.add_argument("--out", type=Path, required=True)
    made = commands.add_parser("manifest")
    made.add_argument("--version", required=True)
    made.add_argument("--commit", required=True)
    made.add_argument("--dir", type=Path, required=True)
    got = commands.add_parser("fetch")
    got.add_argument("--repository", required=True)
    got.add_argument("--commit", required=True)
    got.add_argument("--version", required=True)
    got.add_argument("--dest", type=Path, required=True)
    args = parser.parse_args(argv)
    if args.action == "version-code":
        print(version_code(args.version))
    elif args.action == "sign-apk":
        sign_apk(args.version, args.keystore, args.source, args.out)
        print(f"{args.out.name}：固定发版证书，{APP_ID} {args.version}，不是调试包")
    elif args.action == "manifest":
        manifest = describe(args.version, args.commit, args.dir, notes_for(args.version))
        print("手机包：" + "、".join(kind for kind in ("android", "ios") if kind in manifest))
    else:
        files = fetch(args.repository, args.commit, args.version, args.dest)
        print(f"phone packages: {len(files)} files")


if __name__ == "__main__":
    try:
        main()
    except (ValueError, OSError, KeyError, subprocess.SubprocessError) as error:
        raise SystemExit(str(error)) from None
