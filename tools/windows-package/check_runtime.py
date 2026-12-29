"""Checks that the Windows package carries every file 碧琪's runtime needs.

Two ways this broke before, each time silently:

* The mode plugin's setup.py copies an explicit file list into the user's
  extensions folder.  A module that index.mjs imports but the list forgets
  (workbench.mjs, vendor/) makes the whole plugin fail to load on a new
  install, and with it the upstream watchdog that continues broken turns.
* The bundled OpenClaw core must be a migrated C.le. core; a plain OpenClaw
  build silently misses the moved patches.

  python tools/windows-package/check_runtime.py            # source check
  python tools/windows-package/check_runtime.py --package dist/超級碧琪
"""

import argparse
import os
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SERVICE = ROOT / "services/mode-architecture"
IMPORT = re.compile(r"""(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|new URL\(\s*)['"](\.{1,2}/[^'"]+)['"]""")


def plugin_source(name):
    return SERVICE / name


def setup_copy_list():
    text = plugin_source("setup.py").read_text(encoding="utf-8")
    start = text.index('"index.mjs"')
    block = text[start:text.index(")", start)]
    return set(re.findall(r'"([^"]+)"', block))


def plugin_imports():
    needed, todo = set(), ["index.mjs"]
    while todo:
        name = todo.pop()
        if name in needed:
            continue
        needed.add(name)
        path = plugin_source(name)
        if not path.is_file() or path.suffix not in (".mjs", ".js"):
            continue
        for relative in IMPORT.findall(path.read_text(encoding="utf-8", errors="replace")):
            todo.append(os.path.normpath(str(Path(name).parent / relative)).replace("\\", "/"))
    return needed


def source_problems():
    problems = []
    listed = setup_copy_list()
    for module in ("file-transfer.mjs", "file-copy.ps1", "file-dialog.ps1", "FileDialog.cs", "desktop-files.mjs",):
        if module not in listed:
            problems.append(f"missing transfer module: {module}")
    if not (ROOT / "app/inapp_browser_download.py").is_file():
        problems.append("missing download handler")
    if not (ROOT / "app/inapp_browser_upload.py").is_file():
        problems.append("missing WebView2 upload handler")
    # PowerShell compiles the adjacent C# worker at runtime, outside JS imports.
    for name in sorted(plugin_imports() | {"PathDrag.cs", "WindowCapture.cs"}):
        if not plugin_source(name).exists():
            problems.append(f"mode plugin imports {name}, which does not exist")
        elif not name.startswith("vendor/") and name not in listed:
            problems.append(f"mode plugin imports {name}, but setup.py does not install it")
    return problems


def is_migrated_core(openclaw):
    """A K3 c.4+ core ships pinkie-patches.json and its own compiled chunks.

    The Mac runtime snapshot was derived from the plain OpenClaw build, so its
    file names and hashes do not exist in such a package: build-win.ps1 never
    overlays it there. Verify the patches actually reached the migrated core
    instead of comparing it against a snapshot it was never supposed to take.
    """
    return (Path(openclaw) / "pinkie-patches.json").is_file()


def migrated_core_problems(openclaw):
    problems = []
    dist = Path(openclaw) / "dist"
    # apply-pinkie-managed-skills bakes its scoped-skills block into workspace-*.
    workspaces = [p for p in dist.glob("workspace-*.js")
                  if "pinkie-managed-skills" in p.read_text(encoding="utf-8", errors="replace")]
    if not workspaces:
        problems.append("migrated core is missing the managed-skills patch in workspace-*.js")
    # app.super_pinkie.apply_patch hooks the unrestricted-mode transport.
    transports = [p for p in dist.glob("openai-transport-stream-*.js")
                  if "applyUnrestrictedInjection" in p.read_text(encoding="utf-8", errors="replace")]
    if not transports:
        problems.append("migrated core is missing the C.le. transport patch in dist")
    ai = [p for p in Path(openclaw).rglob("openai-completions-*.mjs")
          if "applyUnrestrictedInjection" in p.read_text(encoding="utf-8", errors="replace")]
    if not ai:
        problems.append("migrated core is missing the C.le. transport patch in @openclaw/ai")
    return problems


def package_problems(package):
    package = Path(package)
    for base in (package, package / "_internal"):
        for relative in ("tools/live-driver", "tools/pc-parallel", "tools/pc-window-card", "tests/fixtures"):
            if (base / relative).exists():
                return [f"test-only directory in Windows package: {relative}"]
    roots = [p.parent for p in package.rglob("node_modules/openclaw/openclaw.mjs")]
    if not roots:
        return [f"no bundled OpenClaw under {package}"]
    openclaw = roots[0]
    if is_migrated_core(openclaw):
        return migrated_core_problems(openclaw)
    return [f"bundled OpenClaw under {package} is not a migrated C.le. core"]


def main(argv=None):
    parser = argparse.ArgumentParser()
    parser.add_argument("--package")
    args = parser.parse_args(argv)
    problems = source_problems()
    if args.package:
        problems += package_problems(args.package)
    for problem in problems:
        print(problem)
    print("runtime files ok" if not problems else f"{len(problems)} runtime file problem(s)")
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
