"""Check the Mac bundle can install and import its mode plugin on a fresh profile."""

import argparse
import json
import os
from pathlib import Path
import runpy
import subprocess
import sys
import tempfile


def check(resource_root, node, *, metre_roles=False):
    root = Path(resource_root).resolve()
    for relative in ("tools/live-driver", "tools/pc-parallel", "tools/pc-window-card", "tests/fixtures"):
        if (root / relative).exists():
            raise RuntimeError(f"test-only directory in Mac package: {relative}")
    setup = root / "services/mode-architecture/setup.py"
    if not setup.is_file():
        raise RuntimeError(f"Mac bundle is missing mode setup: {setup}")

    with tempfile.TemporaryDirectory(prefix="pinkie-mac-package-check-") as temporary:
        home = Path(temporary) / "home"
        config = home / ".openclaw/openclaw.json"
        config.parent.mkdir(parents=True)
        config.write_text("{}\n", encoding="utf-8")
        env = {name: value for name, value in os.environ.items()
               if not name.upper().startswith(("OPENCLAW_", "PINKIE_"))}
        env["HOME"] = str(home)
        env["USERPROFILE"] = str(home)
        env["PINKIE_STATE_ROOT"] = str(Path(temporary) / "state")
        # A source-style test tree has no bundled Node; never fall back to the
        # user's installed App while exercising its setup helper.
        env["PINKIE_APP_PATH"] = str(Path(temporary) / "no-installed-app")
        install = (
            "import importlib.util,sys; "
            "s=importlib.util.spec_from_file_location('pinkie_staged_setup',sys.argv[1]); "
            "m=importlib.util.module_from_spec(s); s.loader.exec_module(m); "
            "m.install(sys.argv[2])"
        )
        result = subprocess.run([sys.executable, "-c", install, str(setup), str(home)],
                                env=env, capture_output=True, text=True, timeout=60)
        if result.returncode:
            raise RuntimeError("Mac bundle could not install its mode plugin:\n" + result.stderr[-3000:])
        installed = home / ".openclaw/extensions/pinkie-mode-architecture/index.mjs"
        if not installed.is_file():
            raise RuntimeError("Mac bundle did not install the mode plugin")
        if "file-transfer.mjs" in installed.read_text(encoding="utf-8"):
            for module in ("file-transfer.mjs", "file-copy.ps1", "file-dialog.ps1", "FileDialog.cs", "desktop-files.mjs",):
                if not installed.with_name(module).is_file():
                    raise RuntimeError(f"missing transfer module: {module}")
        if (installed.parent / "path-drag.mjs").is_file():
            for name in ("PathDrag.cs", "path-drag.ps1"):
                if not (installed.parent / name).is_file():
                    raise RuntimeError(f"Missing window input worker: {name}")
        if (installed.parent / "PinkieHalo.cs").is_file() and not (installed.parent / "WindowCapture.cs").is_file():
            raise RuntimeError("Missing window capture provider: WindowCapture.cs")
        command = 'import {pathToFileURL} from "node:url"; await import(pathToFileURL(process.argv[1]));'
        result = subprocess.run([str(node), "--input-type=module", "-e", command, str(installed)],
                                env=env, capture_output=True, text=True, timeout=60)
        if result.returncode:
            raise RuntimeError("Mac installed mode plugin cannot load its dependencies:\n" + result.stderr[-3000:])
        if metre_roles:
            # The launcher syncs assets with this exact bundled helper.
            asset_tool = root / "services/mode-architecture/metre_role_assets.py"
            result = subprocess.run(
                [sys.executable, "-B", str(asset_tool), str(root / "personas"), str(config.parent),
                 str(Path(temporary) / "backups")],
                env=env, capture_output=True, text=True, timeout=60,
            )
            if result.returncode:
                raise RuntimeError("Mac bundle could not install role assets:\n" + result.stderr[-3000:])
            helper = Path(__file__).resolve().parents[1] / "metre/roles/package-receipt.py"
            return runpy.run_path(str(helper))["snapshot"](root, home)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--resource-root", required=True)
    parser.add_argument("--node", required=True)
    parser.add_argument("--metre-roles-snapshot", type=Path)
    args = parser.parse_args()
    try:
        receipt = check(args.resource_root, args.node, metre_roles=args.metre_roles_snapshot is not None)
        if args.metre_roles_snapshot:
            args.metre_roles_snapshot.write_text(json.dumps(receipt, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    except (OSError, RuntimeError, subprocess.TimeoutExpired) as error:
        print(error, file=sys.stderr)
        return 1
    print("Mac mode plugin fresh-install import OK")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
