#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
VERSION="$(tr -d '[:space:]' < "$REPO_ROOT/VERSION")"
OUTPUT_ROOT="${PINKIE_BUILD_DIR:-$REPO_ROOT/dist}"
# 超級碧琪 has one native shell and one UI source on every release build.
source "$SCRIPT_DIR/native-sources.sh"
NATIVE_SOURCE_DIR="$(native_sources_for_brand "$SCRIPT_DIR")"
APP_NAME="超級碧琪"
BUNDLE_ID="com.cle0726.super-pinkie"
APP_PATH="$OUTPUT_ROOT/$APP_NAME.app"
CONTENTS="$APP_PATH/Contents"
RUNTIME_ROOT="$CONTENTS/Resources/SuperPinkie/runtime"

# Keep the native executable pinned to the same version as OpenClaw's bundled
# @trycua/cua-driver SDK. The archive checksum is published by TryCua for the
# exact universal macOS release.
# This version is deliberately not environment-overridable: the checksum below
# and the bundled JavaScript SDK are both for this exact release.
CUA_DRIVER_VERSION="0.22.0"
CUA_DRIVER_ARCHIVE="cua-driver-rs-$CUA_DRIVER_VERSION-darwin-universal.tar.gz"
CUA_DRIVER_URL="https://github.com/trycua/cua/releases/download/cua-driver-rs-v$CUA_DRIVER_VERSION/$CUA_DRIVER_ARCHIVE"
CUA_DRIVER_SHA256="59603bc7e5f8d9d70f165d87158e577f99227ffcbb91d5fd9f9c688f4beb3727"
CUA_DRIVER_TEAM_ID="YCK386LBJ7"

# The installed App puts its private Node first on PATH during an update. That
# runtime intentionally has no npm, so look for a complete build toolchain
# instead of failing before the old App can be replaced.
if [[ -n "${PINKIE_NODE_BIN:-}" ]]; then
  NODE_CANDIDATES=("$PINKIE_NODE_BIN")
else
  NODE_CANDIDATES=("$(command -v node 2>/dev/null || true)" "$HOME"/.nvm/versions/node/*/bin/node /opt/homebrew/bin/node /usr/local/bin/node)
fi
NODE_BIN=""
NODE_ROOT=""
NPM_ROOT=""
for candidate in "${NODE_CANDIDATES[@]}"; do
  [[ -n "$candidate" && -x "$candidate" ]] || continue
  candidate="$(realpath "$candidate")"
  candidate_root="$(cd "$(dirname "$candidate")/.." && pwd)"
  candidate_npm="$candidate_root/lib/node_modules/npm"
  [[ -f "$candidate_npm/bin/npm-cli.js" ]] || continue
  NODE_BIN="$candidate"
  NODE_ROOT="$candidate_root"
  NPM_ROOT="$candidate_npm"
  break
done
if [[ -z "$NODE_BIN" ]]; then
  echo "error: 构建机没有带 npm 的 Node.js；可通过 PINKIE_NODE_BIN 指定" >&2
  exit 1
fi

# Always install the core runtime from core-manifest.json (its "default",
# or PINKIE_CORE=openclaw|cle). Never read any globally installed OpenClaw on
# the build host, and keep the host's real user folders out of core install,
# Cua staging, skin injection, and runtime patches. npm still reads the host's
# .npmrc when present, while swiftc and codesign keep the real HOME.
OPENCLAW_BUILD_HOME=""
OPENCLAW_CORE_STAGE_ROOT=""
OPENCLAW_COMPAT_STAGE_ROOT=""
CUA_VERIFY_DIR=""
cleanup_build_temps() {
  local target
  for target in "${CUA_VERIFY_DIR:-}" "${OPENCLAW_COMPAT_STAGE_ROOT:-}" "${OPENCLAW_CORE_STAGE_ROOT:-}" "${OPENCLAW_BUILD_HOME:-}"; do
    [[ -n "$target" && -d "$target" ]] || continue
    case "$(basename "$target")" in
      super-pinkie-cua.*|super-pinkie-openclaw.*|super-pinkie-core.*|super-pinkie-home.*) rm -rf "$target" ;;
    esac
  done
}
trap cleanup_build_temps EXIT

CORE_CACHE_ROOT="${PINKIE_CORE_CACHE_DIR:-${XDG_CACHE_HOME:-$HOME/Library/Caches}/SuperPinkie/build/core}"
mkdir -p "$CORE_CACHE_ROOT" "$CORE_CACHE_ROOT/npm-cache"
OPENCLAW_BUILD_HOME="$(mktemp -d "${TMPDIR:-/tmp}/super-pinkie-home.XXXXXX")"
mkdir -p \
  "$OPENCLAW_BUILD_HOME/home" \
  "$OPENCLAW_BUILD_HOME/xdg-config" \
  "$OPENCLAW_BUILD_HOME/xdg-cache" \
  "$OPENCLAW_BUILD_HOME/openclaw-state" \
  "$OPENCLAW_BUILD_HOME/pinkie-state"
BUILD_NPM_USERCONFIG="${npm_config_userconfig:-}"
if [[ -z "$BUILD_NPM_USERCONFIG" && -f "$HOME/.npmrc" ]]; then
  BUILD_NPM_USERCONFIG="$HOME/.npmrc"
fi
if [[ -z "$BUILD_NPM_USERCONFIG" ]]; then
  BUILD_NPM_USERCONFIG="$OPENCLAW_BUILD_HOME/home/.npmrc"
fi
run_with_isolated_home() {
  env \
    HOME="$OPENCLAW_BUILD_HOME/home" \
    XDG_CONFIG_HOME="$OPENCLAW_BUILD_HOME/xdg-config" \
    XDG_CACHE_HOME="$OPENCLAW_BUILD_HOME/xdg-cache" \
    OPENCLAW_HOME="$OPENCLAW_BUILD_HOME/home" \
    OPENCLAW_STATE_DIR="$OPENCLAW_BUILD_HOME/openclaw-state" \
    PINKIE_STATE_ROOT="$OPENCLAW_BUILD_HOME/pinkie-state" \
    npm_config_cache="${npm_config_cache:-$CORE_CACHE_ROOT/npm-cache}" \
    npm_config_userconfig="$BUILD_NPM_USERCONFIG" \
    "$@"
}

OPENCLAW_CORE_STAGE_ROOT="$(mktemp -d "${TMPDIR:-/tmp}/super-pinkie-core.XXXXXX")"
# manifest.mjs install 最后一行输出 {"core","version","node","sha256","packageRoot"}：
# 照旧打进构建日志，同时截下来写进 build-info.json 的 core / coreVersion / coreSha256。
CORE_INSTALL_OUT="$OPENCLAW_BUILD_HOME/core-install.out"
if ! run_with_isolated_home env PATH="$(dirname "$NODE_BIN"):$PATH" \
  "$NODE_BIN" "$REPO_ROOT/tools/core/manifest.mjs" install \
  --root "$REPO_ROOT" \
  --prefix "$OPENCLAW_CORE_STAGE_ROOT" \
  --cache-dir "$CORE_CACHE_ROOT" > "$CORE_INSTALL_OUT"; then
  cat "$CORE_INSTALL_OUT"
  echo "error: core-manifest.json 的内核没装上" >&2
  exit 1
fi
cat "$CORE_INSTALL_OUT"
CORE_INSTALL_INFO="$(grep '^{"core":' "$CORE_INSTALL_OUT" | tail -n 1 || true)"
if [[ -z "$CORE_INSTALL_INFO" ]]; then
  echo "error: 内核装完没输出 core/version/sha256，写不了 build-info.json" >&2
  exit 1
fi
OPENCLAW_ROOT="$OPENCLAW_CORE_STAGE_ROOT/node_modules/openclaw"
if [[ ! -f "$OPENCLAW_ROOT/package.json" || ! -f "$OPENCLAW_ROOT/openclaw.mjs" ]]; then
  echo "error: 无法确认 core-manifest.json 安装的内核包目录：$OPENCLAW_ROOT" >&2
  exit 1
fi

# The pinned 2026.7.1-2 runtime predates CLE Kk's separately versioned Cua
# JavaScript bridge. Add that small SDK only inside an isolated build copy;
# never mutate any host package.
CUA_SDK_PACKAGE="$OPENCLAW_ROOT/node_modules/@trycua/cua-driver/package.json"
if [[ ! -f "$CUA_SDK_PACKAGE" ]]; then
  OPENCLAW_COMPAT_STAGE_ROOT="$(mktemp -d "${TMPDIR:-/tmp}/super-pinkie-openclaw.XXXXXX")"
  STAGED_OPENCLAW_ROOT="$OPENCLAW_COMPAT_STAGE_ROOT/openclaw"
  ditto --norsrc --noextattr "$OPENCLAW_ROOT" "$STAGED_OPENCLAW_ROOT"
  install_packed_package() {
    local spec="$1" scope="$2" package_name="$3" archive target
    archive="$(run_with_isolated_home "$NODE_BIN" "$NPM_ROOT/bin/npm-cli.js" pack "$spec" \
      --pack-destination "$OPENCLAW_COMPAT_STAGE_ROOT" --silent | tail -n 1)"
    [[ -n "$archive" && -f "$OPENCLAW_COMPAT_STAGE_ROOT/$archive" ]] || {
      echo "error: 无法获取定版构建依赖 $spec" >&2
      exit 1
    }
    target="$STAGED_OPENCLAW_ROOT/node_modules/$scope/$package_name"
    mkdir -p "$target"
    tar -xzf "$OPENCLAW_COMPAT_STAGE_ROOT/$archive" --strip-components=1 -C "$target"
  }
  install_packed_package "@trycua/cua-driver@$CUA_DRIVER_VERSION" "@trycua" "cua-driver"
  install_packed_package "@ubjs/core@0.31.0-3" "@ubjs" "core"
  install_packed_package "@ubjs/node@0.31.0-3" "@ubjs" "node"
  OPENCLAW_ROOT="$STAGED_OPENCLAW_ROOT"
  CUA_SDK_PACKAGE="$OPENCLAW_ROOT/node_modules/@trycua/cua-driver/package.json"
fi
CUA_SDK_VERSION="$("$NODE_BIN" -e 'process.stdout.write(require(process.argv[1]).version || "")' "$CUA_SDK_PACKAGE")"
if [[ "$CUA_SDK_VERSION" != "$CUA_DRIVER_VERSION" ]]; then
  echo "error: cua-driver 原生程序 $CUA_DRIVER_VERSION 与 SDK $CUA_SDK_VERSION 不兼容" >&2
  exit 1
fi

CUA_CACHE_ROOT="${PINKIE_CUA_DRIVER_CACHE_DIR:-${XDG_CACHE_HOME:-$HOME/Library/Caches}/SuperPinkie/build/cua-driver}"
mkdir -p "$CUA_CACHE_ROOT"
chmod 700 "$CUA_CACHE_ROOT"
CUA_CACHE_DIR="$CUA_CACHE_ROOT/$CUA_DRIVER_VERSION"
CUA_DRIVER_ARCHIVE_SOURCE="$CUA_CACHE_DIR/$CUA_DRIVER_ARCHIVE"
if [[ ! -f "$CUA_DRIVER_ARCHIVE_SOURCE" ]] \
  || [[ "$(shasum -a 256 "$CUA_DRIVER_ARCHIVE_SOURCE" 2>/dev/null | awk '{print $1}')" != "$CUA_DRIVER_SHA256" ]]; then
  command -v curl >/dev/null 2>&1 || { echo "error: 构建机没有 curl，无法获取桌面执行器" >&2; exit 1; }
  mkdir -p "$CUA_CACHE_DIR"
  chmod 700 "$CUA_CACHE_DIR"
  CUA_ARCHIVE_TEMP="$CUA_DRIVER_ARCHIVE_SOURCE.download.$$"
  curl -fL --retry 3 --retry-all-errors -o "$CUA_ARCHIVE_TEMP" "$CUA_DRIVER_URL"
  ACTUAL_CUA_SHA256="$(shasum -a 256 "$CUA_ARCHIVE_TEMP" | awk '{print $1}')"
  if [[ "$ACTUAL_CUA_SHA256" != "$CUA_DRIVER_SHA256" ]]; then
    echo "error: cua-driver 校验失败（期望 $CUA_DRIVER_SHA256，实际 $ACTUAL_CUA_SHA256）" >&2
    exit 1
  fi
  mv "$CUA_ARCHIVE_TEMP" "$CUA_DRIVER_ARCHIVE_SOURCE"
fi

# Verify the complete notarized app, not only a bare executable. macOS TCC is
# attached to this stable Developer ID identity; re-signing a copied binary
# would make the user's Accessibility/Screen Recording toggles ineffective.
CUA_VERIFY_DIR="$(mktemp -d "${TMPDIR:-/tmp}/super-pinkie-cua.XXXXXX")"
tar -xzf "$CUA_DRIVER_ARCHIVE_SOURCE" -C "$CUA_VERIFY_DIR"
CUA_DRIVER_APP_SOURCE="$CUA_VERIFY_DIR/cua-driver-rs-$CUA_DRIVER_VERSION-darwin-universal/CuaDriver.app"
CUA_DRIVER_APP_BIN="$CUA_DRIVER_APP_SOURCE/Contents/MacOS/cua-driver"
if [[ ! -x "$CUA_DRIVER_APP_BIN" ]] \
  || ! codesign --verify --deep --strict "$CUA_DRIVER_APP_SOURCE" \
  || [[ "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$CUA_DRIVER_APP_SOURCE/Contents/Info.plist" 2>/dev/null)" != "com.trycua.driver" ]] \
  || [[ "$(codesign -dvv "$CUA_DRIVER_APP_SOURCE" 2>&1 | sed -n 's/^TeamIdentifier=//p')" != "$CUA_DRIVER_TEAM_ID" ]] \
  || ! "$CUA_DRIVER_APP_BIN" --version 2>/dev/null | grep -Fq "cua-driver $CUA_DRIVER_VERSION"; then
  echo "error: CuaDriver.app 的版本、签名或身份校验失败" >&2
  exit 1
fi

PYTHON_DRIVER="${PINKIE_PYTHON_BIN:-}"
if [[ -z "$PYTHON_DRIVER" ]]; then
  for candidate in \
    "$HOME/.workbuddy/binaries/python/envs/default/bin/python" \
    "$(command -v python3 2>/dev/null || true)"; do
    if [[ -x "$candidate" ]] && "$candidate" -c 'import edge_tts' >/dev/null 2>&1; then
      PYTHON_DRIVER="$candidate"
      break
    fi
  done
fi
if [[ -z "$PYTHON_DRIVER" || ! -x "$PYTHON_DRIVER" ]]; then
  echo "error: 构建机没有同时带 edge-tts 的 Python；可通过 PINKIE_PYTHON_BIN 指定" >&2
  exit 1
fi
PYTHON_BASE="$("$PYTHON_DRIVER" -c 'import sys; print(sys.base_prefix)')"
PYTHON_SITE_PACKAGES="$("$PYTHON_DRIVER" -c 'import sysconfig; print(sysconfig.get_paths()["purelib"])')"
PYTHON_LICENSE="$("$PYTHON_DRIVER" -c 'import pathlib,sysconfig; print(pathlib.Path(sysconfig.get_paths()["stdlib"])/"LICENSE.txt")')"
NODE_VERSION="$("$NODE_BIN" --version | sed 's/^v//')"
NPM_VERSION="$("$NODE_BIN" "$NPM_ROOT/bin/npm-cli.js" --version)"
OPENCLAW_VERSION="$("$NODE_BIN" -e 'console.log(require(process.argv[1]).version)' "$OPENCLAW_ROOT/package.json")"
PYTHON_VERSION="$("$PYTHON_DRIVER" -c 'import sys; print(".".join(map(str,sys.version_info[:3])))')"

rm -rf "$APP_PATH"
mkdir -p "$CONTENTS/MacOS" "$CONTENTS/Resources"

xcrun swiftc -parse-as-library -O \
  "$NATIVE_SOURCE_DIR/MaterialPreview.swift" \
  "$NATIVE_SOURCE_DIR/BrowserControl.swift" \
  "$NATIVE_SOURCE_DIR/ChatGPTBackgroundWorker.swift" \
  "$NATIVE_SOURCE_DIR/PinkieNative.swift" \
  "$NATIVE_SOURCE_DIR/LauncherRuntime.swift" \
  "$NATIVE_SOURCE_DIR/LauncherViews.swift" \
  "$NATIVE_SOURCE_DIR/LauncherServices.swift" \
  "$NATIVE_SOURCE_DIR/LauncherBrowser.swift" \
  "$NATIVE_SOURCE_DIR/LauncherWorkspace.swift" \
  "$NATIVE_SOURCE_DIR/LauncherWebBridge.swift" \
  "$NATIVE_SOURCE_DIR/AppWindow.swift" \
  "$NATIVE_SOURCE_DIR/Launcher.swift" \
  -framework AppKit \
  -framework AVFoundation \
  -framework Carbon \
  -framework Foundation \
  -framework Speech \
  -framework UserNotifications \
  -framework WebKit \
  -o "$CONTENTS/MacOS/Launcher"

cp "$REPO_ROOT/ui/assets/PinkieAppIcon.icns" "$CONTENTS/Resources/PinkieAppIcon.icns"
mkdir -p "$CONTENTS/Resources/SuperPinkie/desktop/macos/pinkie"
# Ship only the native sources that produced the Pinkie executable.
ditto "$NATIVE_SOURCE_DIR" "$CONTENTS/Resources/SuperPinkie/desktop/macos/pinkie/Sources"
for bundle_part in VERSION ui personas installer patch; do
  ditto "$REPO_ROOT/$bundle_part" "$CONTENTS/Resources/SuperPinkie/$bundle_part"
done
mkdir -p "$CONTENTS/Resources/SuperPinkie/tools/ui-parity" "$CONTENTS/Resources/SuperPinkie/tools/assets" "$CONTENTS/Resources/SuperPinkie/tools/cle"
cp "$REPO_ROOT/tools/ui-parity/bundle.py" "$REPO_ROOT/tools/ui-parity/sw_cache.py" "$CONTENTS/Resources/SuperPinkie/tools/ui-parity/"
cp "$REPO_ROOT/tools/assets/stamp.mjs" "$CONTENTS/Resources/SuperPinkie/tools/assets/"
cp "$REPO_ROOT/tools/cle/patch-sync-table.mjs" "$CONTENTS/Resources/SuperPinkie/tools/cle/"
for service in party roundtable tts; do
  mkdir -p "$CONTENTS/Resources/SuperPinkie/services/$service"
  cp "$REPO_ROOT/services/$service/"*.py "$CONTENTS/Resources/SuperPinkie/services/$service/"
done
cp "$REPO_ROOT/services/process_io.py" "$CONTENTS/Resources/SuperPinkie/services/process_io.py"
cp "$REPO_ROOT/services/state_root.py" "$CONTENTS/Resources/SuperPinkie/services/state_root.py"
cp "$REPO_ROOT/services/http_drain.py" "$CONTENTS/Resources/SuperPinkie/services/http_drain.py"
cp "$REPO_ROOT/services/party/identities.json" "$CONTENTS/Resources/SuperPinkie/services/party/identities.json"
cp "$REPO_ROOT/services/party/openclaw-live.mjs" "$CONTENTS/Resources/SuperPinkie/services/party/openclaw-live.mjs"
mkdir -p "$CONTENTS/Resources/SuperPinkie/services/context"
for context_file in context_budget.py setup.py budget.mjs policy.json; do
  cp "$REPO_ROOT/services/context/$context_file" "$CONTENTS/Resources/SuperPinkie/services/context/$context_file"
done
mkdir -p "$CONTENTS/Resources/SuperPinkie/services/project-scope"
for scope_file in index.mjs setup.py package.json openclaw.plugin.json; do
  cp "$REPO_ROOT/services/project-scope/$scope_file" "$CONTENTS/Resources/SuperPinkie/services/project-scope/"
done
mkdir -p "$CONTENTS/Resources/SuperPinkie/services/mode-architecture"
for architecture_file in index.mjs memory.mjs learning.mjs reasoning.mjs work-kinds.mjs run-contract.mjs model-sync.mjs web-gpt-activity.mjs web-gpt-connection.mjs web-gpt-project-context.mjs ask.mjs reply-hygiene.mjs setup.py package.json openclaw.plugin.json first-person.mjs settings-guard.mjs metre-lock.mjs metre-lock-hash.json openclaw-paths.mjs; do
  cp "$REPO_ROOT/services/mode-architecture/$architecture_file" "$CONTENTS/Resources/SuperPinkie/services/mode-architecture/"
done
# setup.py also installs the imported learning, workbench and vendor modules.
# Ship the complete shared service, not only index.mjs's former shortlist.
ditto --norsrc --noextattr "$REPO_ROOT/services/mode-architecture" "$CONTENTS/Resources/SuperPinkie/services/mode-architecture"
mkdir -p "$CONTENTS/Resources/SuperPinkie/services/first-person-renderer"
for renderer_file in index.mjs setup.py package.json openclaw.plugin.json; do
  cp "$REPO_ROOT/services/first-person-renderer/$renderer_file" "$CONTENTS/Resources/SuperPinkie/services/first-person-renderer/"
done
mkdir -p "$CONTENTS/Resources/SuperPinkie/services/watchdog"
cp "$REPO_ROOT/services/watchdog/cle-watchdog.sh" "$CONTENTS/Resources/SuperPinkie/services/watchdog/cle-watchdog.sh"
cp "$REPO_ROOT/services/watchdog/ai.openclaw.watchdog.plist.in" "$CONTENTS/Resources/SuperPinkie/services/watchdog/ai.openclaw.watchdog.plist.in"
ditto "$REPO_ROOT/services/chatgpt-collab" "$CONTENTS/Resources/SuperPinkie/services/chatgpt-collab"
# The normal setup script looks for skills/ and would copy over users'
# workspace versions. Keep the packaged set in its own low-priority root.
# Community skills (skills/community-skills.json) ship beside them; the router in
# services/mode-architecture/skill-routes.mjs hands their paths to the model.
COMMUNITY_SKILLS="$("$NODE_BIN" -e 'const m = require(process.argv[1]); console.log([...(m.own || []), ...m.skills].map(s => s.name).join(" "))' "$REPO_ROOT/skills/community-skills.json")"
[[ -n "$COMMUNITY_SKILLS" ]] || { echo "community skill manifest is empty" >&2; exit 1; }
for skill in deep-think pinkie-deep-research web-gpt-collab pinkie-skill-library $COMMUNITY_SKILLS; do
  [[ -f "$REPO_ROOT/skills/$skill/SKILL.md" ]] || { echo "missing skill: $skill" >&2; exit 1; }
  ditto --norsrc --noextattr "$REPO_ROOT/skills/$skill" "$CONTENTS/Resources/SuperPinkie/bundled-skills/$skill"
done
cp "$REPO_ROOT/skills/THIRD_PARTY_SKILLS.md" "$CONTENTS/Resources/SuperPinkie/bundled-skills/THIRD_PARTY_SKILLS.md"

# The shipped App owns its runtime. User configuration, model keys, history and
# workspaces remain in ~/.openclaw and are deliberately not copied into it.
mkdir -p "$RUNTIME_ROOT/bin" "$RUNTIME_ROOT/licenses"
cp "$NODE_BIN" "$RUNTIME_ROOT/bin/node"
cp "$CUA_DRIVER_ARCHIVE_SOURCE" "$RUNTIME_ROOT/cua-driver-helper.tar.gz"
ditto --norsrc --noextattr "$NPM_ROOT" "$RUNTIME_ROOT/node_modules/npm"
ditto --norsrc --noextattr "$OPENCLAW_ROOT" "$RUNTIME_ROOT/openclaw"
ln -s "../openclaw/openclaw.mjs" "$RUNTIME_ROOT/bin/openclaw"
ln -s "../node_modules/npm/bin/npm-cli.js" "$RUNTIME_ROOT/bin/npm"
ln -s "../node_modules/npm/bin/npx-cli.js" "$RUNTIME_ROOT/bin/npx"
chmod 755 "$RUNTIME_ROOT/bin/node" "$RUNTIME_ROOT/openclaw/openclaw.mjs"

ditto --norsrc --noextattr "$PYTHON_BASE" "$RUNTIME_ROOT/python"
BUNDLED_PURELIB="$("$RUNTIME_ROOT/python/bin/python3" -c 'import sysconfig; print(sysconfig.get_paths()["purelib"])')"
if [[ "$PYTHON_SITE_PACKAGES" != "$BUNDLED_PURELIB" ]]; then
  mkdir -p "$BUNDLED_PURELIB"
  ditto --norsrc --noextattr "$PYTHON_SITE_PACKAGES" "$BUNDLED_PURELIB"
fi
"$RUNTIME_ROOT/python/bin/python3" -c 'import aiohttp,edge_tts,sqlite3,ssl' >/dev/null

cp "$OPENCLAW_ROOT/LICENSE" "$RUNTIME_ROOT/licenses/OpenClaw-LICENSE"
cp "$NODE_ROOT/LICENSE" "$RUNTIME_ROOT/licenses/Node.js-LICENSE"
cp "$NPM_ROOT/LICENSE" "$RUNTIME_ROOT/licenses/npm-LICENSE"
cp "$PYTHON_LICENSE" "$RUNTIME_ROOT/licenses/Python-LICENSE.txt"
cp "$SCRIPT_DIR/THIRD_PARTY_NOTICES.md" "$RUNTIME_ROOT/THIRD_PARTY_NOTICES.md"
sed \
  -e "s/@ARCH@/$(uname -m)/g" \
  -e "s/@NODE_VERSION@/$NODE_VERSION/g" \
  -e "s/@NPM_VERSION@/$NPM_VERSION/g" \
  -e "s/@OPENCLAW_VERSION@/$OPENCLAW_VERSION/g" \
  -e "s/@CUA_DRIVER_VERSION@/$CUA_DRIVER_VERSION/g" \
  -e "s/@PYTHON_VERSION@/$PYTHON_VERSION/g" \
  "$SCRIPT_DIR/runtime-manifest.json.in" > "$RUNTIME_ROOT/runtime-manifest.json"

# #786 类防线：记录补丁前的内核快照（含 UI 资产），与 build-win.ps1 对齐。
# 打补丁后由 --check-snapshot 对每个新增/变化的 dist JS 跑 node --check。
run_with_isolated_home "$RUNTIME_ROOT/bin/node" \
  "$REPO_ROOT/tools/core/verify-cle-patches.mjs" \
  --openclaw-root "$RUNTIME_ROOT/openclaw" \
  --snapshot-out "$RUNTIME_ROOT/pinkie-syntax-before.json"

# Patch the copied OpenClaw package before signing. Build-only mode never
# touches the user's config, personas or history. (超級碧琪 only.)
run_with_isolated_home env \
  PATH="$RUNTIME_ROOT/bin:/usr/bin:/bin:/usr/sbin:/sbin" \
  OPENCLAW_ROOT="$RUNTIME_ROOT/openclaw" \
  PINKIE_APP_PATH="$APP_PATH" \
  PINKIE_OPENCLAW_BIN="$RUNTIME_ROOT/bin/openclaw" \
  PINKIE_PYTHON_BIN="$RUNTIME_ROOT/python/bin/python3" \
  PINKIE_PATCH_BACKUP_ROOT="$RUNTIME_ROOT/patch-originals" \
  PINKIE_BUNDLE_BUILD_ONLY=1 \
  PINKIE_SKIP_APP_BUNDLES=1 \
  /bin/bash "$REPO_ROOT/installer/macos/apply-theme.sh"

# K3: a c.4+ core ships pinkie-patches.json recording this patch as already
# baked into its source; re-running it would rewrite files the core compiled.
# Ask the shared sync table first. A failed or unknown decision stops the build
# (fail closed) instead of silently skipping or applying anyway.
MANAGED_SKILLS_DECISION="$(run_with_isolated_home "$RUNTIME_ROOT/bin/node" \
  "$REPO_ROOT/tools/cle/patch-sync-table.mjs" --check-skip \
  "$RUNTIME_ROOT/openclaw" "$REPO_ROOT/patch/apply-pinkie-managed-skills.mjs")" || {
  echo "error: patch-sync-table --check-skip failed for apply-pinkie-managed-skills.mjs" >&2
  exit 1
}
case "$MANAGED_SKILLS_DECISION" in
  skip)
    echo "  migrated apply-pinkie-managed-skills.mjs  already in cle-core source, skipped"
    ;;
  pending-sync|apply)
    run_with_isolated_home env OPENCLAW_ROOT="$RUNTIME_ROOT/openclaw" \
      "$RUNTIME_ROOT/bin/node" "$REPO_ROOT/patch/apply-pinkie-managed-skills.mjs"
    ;;
  *)
    echo "error: patch-sync-table --check-skip returned an unknown decision: $MANAGED_SKILLS_DECISION" >&2
    exit 1
    ;;
esac

# 补丁/UI 注入后：对所有变化过的 dist JS 跑 node --check，失败即中止。
run_with_isolated_home "$RUNTIME_ROOT/bin/node" \
  "$REPO_ROOT/tools/core/verify-cle-patches.mjs" \
  --openclaw-root "$RUNTIME_ROOT/openclaw" \
  --check-snapshot "$RUNTIME_ROOT/pinkie-syntax-before.json"
rm -f "$RUNTIME_ROOT/pinkie-syntax-before.json"

sed \
  -e "s/@VERSION@/$VERSION/g" \
  "$SCRIPT_DIR/Info.plist.in" > "$CONTENTS/Info.plist"

run_with_isolated_home "$PYTHON_DRIVER" "$REPO_ROOT/tools/macos-package/check_runtime.py" \
  --resource-root "$CONTENTS/Resources/SuperPinkie" --node "$RUNTIME_ROOT/bin/node" \
  --metre-roles-snapshot "$OUTPUT_ROOT/macos-metre-roles-runtime.json"

run_with_isolated_home "$PYTHON_DRIVER" "$REPO_ROOT/tools/ui-parity/bundle.py" check \
  --control-ui "$RUNTIME_ROOT/openclaw/dist/control-ui" --output "$OUTPUT_ROOT/macos-ui-manifest.json"

# 产品设定防护开关：写死在包里（build-info.json），运行时只认这个文件，不读环境变量。
#  - CI 发版（release.yml 设 PINKIE_RELEASE_BUILD=1）→ 正式版，防护开；
#  - 用户机器上 git 更新后本地重新打包：现装的 App 是正式版就继续是正式版（只会开、不会关），
#    并带上更新时验过的发布签名（stage-git-update.py 写的 release-signature.json）；
#  - 其它（作者开发、隔离测试）→ 开发版，防护关。
PINKIE_STATE_ROOT_FOR_GUARD="${PINKIE_STATE_ROOT:-$HOME/Library/Application Support/SuperPinkie}"
GUARD_CHANNEL="dev"
if [[ "${PINKIE_RELEASE_BUILD:-0}" == "1" ]]; then
  GUARD_CHANNEL="release"
else
  for installed_root in "${PINKIE_APP_ROOT:-}" /Applications "$HOME/Applications"; do
    installed_info="$installed_root/$APP_NAME.app/Contents/Resources/SuperPinkie/build-info.json"
    if [[ -n "$installed_root" && -f "$installed_info" ]] && grep -q '"guard": *true' "$installed_info"; then
      GUARD_CHANNEL="release"
      break
    fi
  done
fi
if [[ "$GUARD_CHANNEL" == "release" ]]; then
  cp "$REPO_ROOT/ui/assets/laolao-splash-release.mp4" "$CONTENTS/Resources/SuperPinkie/ui/assets/laolao-splash.mp4"
  cp "$REPO_ROOT/ui/assets/laolao-splash-video-poster-release.png" "$CONTENTS/Resources/SuperPinkie/ui/assets/laolao-splash-video-poster.png"
fi
GUARD_COMMIT="$(git -C "$REPO_ROOT" rev-parse HEAD 2>/dev/null || true)"
"$RUNTIME_ROOT/bin/node" - "$CONTENTS/Resources/SuperPinkie/build-info.json" "$GUARD_CHANNEL" "$VERSION" "$GUARD_COMMIT" "$PINKIE_STATE_ROOT_FOR_GUARD/updates/release-signature.json" "$CORE_INSTALL_INFO" <<'NODE'
const fs = require('fs');
const [file, channel, version, commit, sigFile, coreJson] = process.argv.slice(2);
const info = {guard: channel === 'release', channel, version, commit};
// 内核来源只是附加字段：channel / guard 仍只有 dev / release，给 guard.mjs 用，这里不碰。
const core = JSON.parse(coreJson);
if (core.core !== 'openclaw' && core.core !== 'cle') throw new Error(`build-info: 认不出的内核 ${JSON.stringify(core.core)}`);
info.core = core.core;
info.coreVersion = String(core.version || '');
info.coreSha256 = core.sha256 || null;
if (channel === 'release') {
  const fb = {};
  if (process.env.PINKIE_FEEDBACK_REPO) fb.repo = process.env.PINKIE_FEEDBACK_REPO.trim();
  if (process.env.PINKIE_FEEDBACK_PUBLIC_KEY) fb.publicKey = process.env.PINKIE_FEEDBACK_PUBLIC_KEY.trim();
  if (process.env.PINKIE_FEEDBACK_TOKEN) fb.token = process.env.PINKIE_FEEDBACK_TOKEN.trim();
  if (process.env.PINKIE_FEEDBACK_RELAY_URL) fb.endpoint = process.env.PINKIE_FEEDBACK_RELAY_URL.trim();
  if (Object.keys(fb).length) info.feedback = fb;
}
try {
  const sig = JSON.parse(fs.readFileSync(sigFile, 'utf8'));
  if (channel === 'release' && sig.commit === commit && String(sig.version).replace(/^v/, '') === version) info.release = {version, commit, signature: sig.signature};
} catch {}
fs.writeFileSync(file, JSON.stringify(info, null, 2) + '\n');
NODE
"$RUNTIME_ROOT/bin/node" "$REPO_ROOT/installer/guard/guard.mjs" stamp-personas "$CONTENTS/Resources/SuperPinkie/personas" --version "$VERSION" --commit "$GUARD_COMMIT" --channel "$GUARD_CHANNEL"
"$RUNTIME_ROOT/bin/node" "$REPO_ROOT/installer/guard/guard.mjs" manifest "$CONTENTS/Resources/SuperPinkie" --commit "$GUARD_COMMIT"
if [[ -n "${PINKIE_GUARD_SIGNING_KEY_FILE:-}" ]]; then
  "$RUNTIME_ROOT/bin/node" "$REPO_ROOT/installer/guard/guard.mjs" sign "$CONTENTS/Resources/SuperPinkie" "$PINKIE_GUARD_SIGNING_KEY_FILE"
elif [[ "$GUARD_CHANNEL" == "release" && "${PINKIE_RELEASE_BUILD:-0}" == "1" ]]; then
  echo "正式版打包缺少防护签名私钥（PINKIE_GUARD_SIGNING_KEY_FILE）" >&2
  exit 1
fi

SIGN_IDENTITY="${PINKIE_CODESIGN_IDENTITY:--}"
codesign --force --deep --options runtime --sign "$SIGN_IDENTITY" "$APP_PATH"
if [[ "$SIGN_IDENTITY" == "-" ]]; then
  # Ad-hoc signing normally derives a CDHash-only designated requirement. Every
  # rebuild then looks like a different App to TCC even though the permission
  # toggle still appears enabled. Give local builds a stable bundle-identifier
  # requirement; Developer ID builds keep their stronger certificate-derived DR.
  codesign --force --options runtime --sign - \
    --requirements '=designated => identifier "com.cle0726.super-pinkie"' \
    "$APP_PATH"
fi
codesign --verify --deep --strict "$APP_PATH"
ARCHIVE_BASE="super-pinkie-macos"
ARCHIVE_PATH="$OUTPUT_ROOT/$ARCHIVE_BASE-$VERSION.zip"
ARCHIVE_TEMP="$OUTPUT_ROOT/.$ARCHIVE_BASE-$VERSION.zip.$$"
# ditto does not reliably replace an existing archive. Build a complete new
# archive beside it, then atomically swap it into place so releases can never
# silently retain yesterday's ZIP.
ditto -c -k --sequesterRsrc --keepParent "$APP_PATH" "$ARCHIVE_TEMP"
mv -f "$ARCHIVE_TEMP" "$ARCHIVE_PATH"

echo "$APP_PATH"
