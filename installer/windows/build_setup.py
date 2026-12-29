"""Windows offline setup: build only from a verified, signed release ZIP."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile
import zipfile

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
PREFIX = "超級碧琪/"


def digest(path):
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def verify_release(path, saved):
    manifest = json.loads(saved.read_bytes())
    name = f"super-pinkie-windows-{manifest['version']}-portable.zip"
    sha = digest(path)
    subprocess.run(["node", str(ROOT / "installer/guard/guard.mjs"), "verify-latest", str(saved),
                    "--asset", name, "--sha256", sha], check=True)
    return inspect_zip(path, manifest, sha)


def inspect_zip(path, manifest, actual_sha=None):
    version, commit = manifest["version"], manifest["commit"]
    if not re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+", version) or not re.fullmatch(r"[a-f0-9]{40}", commit):
        raise ValueError("Invalid version or source commit")
    asset = manifest["assets"][f"super-pinkie-windows-{version}-portable.zip"]
    if path.stat().st_size != asset["size"] or (actual_sha or digest(path)) != asset["sha256"]:
        raise ValueError("Portable ZIP does not match signed manifest")
    with zipfile.ZipFile(path) as z:
        info = json.loads(z.read(PREFIX + "_internal/build-info.json").decode("utf-8-sig"))
        if (info["channel"], info["version"], info["commit"]) != ("release", version, commit) or info["guard"] is not True:
            raise ValueError("Wrong portable build")
        z.getinfo(PREFIX + "超級碧琪.exe")
        seen = set()
        size = longest = 0
        for entry in z.infolist():
            if entry.orig_filename != entry.filename:
                raise ValueError("Noncanonical ZIP path")
            rel = entry.filename.removeprefix(PREFIX)
            if not rel and entry.is_dir():
                continue
            if not entry.filename.startswith(PREFIX) or not (rel == "超級碧琪.exe" or rel.startswith("_internal/")):
                raise ValueError("Unexpected package structure")
            if any(not x or x.endswith((" ", ".")) or re.search(r'[\x00-\x1f<>:"\\|?*]', x)
                   or re.match(r"(?i)^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)", x)
                   for x in rel.removesuffix("/").split("/")):
                raise ValueError("Invalid package path")
            if rel.lower() in seen or (entry.external_attr >> 16) & 0o170000 == 0o120000:
                raise ValueError("Duplicate entry or symbolic link")
            seen.add(rel.lower())
            size += entry.file_size
            longest = max(longest, len(rel.encode("utf-16-le")) // 2)
    return version, size, longest, asset["sha256"]


def compile_exe(out, sources, assets, *, ui=False, test=False):
    fx = Path(os.environ["WINDIR"]) / "Microsoft.NET/Framework64/v4.0.30319"
    command = [str(fx / "csc.exe"), "/nologo", "/platform:x64", "/optimize+", "/codepage:65001",
               "/target:exe" if test else "/target:winexe", f"/out:{out}", "/r:System.Windows.Forms.dll",
               "/r:System.IO.Compression.dll", "/r:System.Management.dll", "/r:Microsoft.CSharp.dll",
               f"/win32icon:{ROOT / 'ui/assets/favicon.ico'}", f"/win32manifest:{HERE / 'app.manifest'}"]
    if ui:
        command += [f"/r:{fx / 'WPF' / (ref + '.dll')}" for ref in
                    ("WindowsBase", "PresentationCore", "PresentationFramework")]
        command += ["/r:System.Xaml.dll"]
    if test:
        command.append("/define:TEST_INSTALLER")
    command.extend(f"/resource:{p},{name}" for name, p in assets.items())
    subprocess.run(command + list(map(str, sources)), check=True)


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--portable", type=Path, required=True)
    ap.add_argument("--manifest", type=Path, required=True)
    ap.add_argument("--out", type=Path, required=True)
    ap.add_argument("--test-build", action="store_true", help="Build the isolated test harness, not a distributable")
    ap.add_argument("--zip", type=Path, help="Also write the download ZIP that holds only the setup EXE")
    args = ap.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=args.out) as tmp:
        tmp = Path(tmp)
        raw = args.manifest.read_bytes()
        saved = tmp / "latest.json"
        saved.write_bytes(raw)
        version, size, longest, sha = verify_release(args.portable, saved)
        generated = tmp / "Build.cs"
        generated.write_text(f'''[assembly:System.Runtime.Versioning.TargetFramework(".NETFramework,Version=v4.8")]
[assembly:System.Reflection.AssemblyProduct("Super Pinkie")]
[assembly:System.Reflection.AssemblyVersion("{version}.0")]
internal static class Build {{
    internal const string Version = "{version}", Hash = "{sha}";
    internal const long Size = {size}L;
    internal const int Longest = {longest};
}}''', encoding="utf-8")
        remove = tmp / "Uninstall.exe"
        compile_exe(remove, [generated, HERE / "Integration.cs", HERE / "Remove.cs"], {})
        name = "test-installer.exe" if args.test_build else f"SuperPinkie-Setup-{version}.exe"
        target = args.out / name
        if target.exists():
            raise FileExistsError(target)
        compile_exe(tmp / name, [generated, HERE / "Integration.cs", HERE / "Existing.cs", HERE / "Setup.cs",
                                 *([HERE / "ReinstallTest.cs"] if args.test_build else [])],
                    {"Portable": args.portable.resolve(), "Remove": remove, "Wizard": HERE / "Wizard.xaml",
                     "Logo": ROOT / "ui/assets/PinkieAppIcon.png"}, ui=True, test=args.test_build)
        (tmp / name).replace(target)
        if args.zip:
            with zipfile.ZipFile(args.zip, "x", zipfile.ZIP_STORED) as z:  # the payload is already compressed
                z.write(target, name)
            print(args.zip, digest(args.zip))
        print(target, digest(target))


if __name__ == "__main__":
    main()
