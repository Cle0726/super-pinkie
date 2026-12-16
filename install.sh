#!/usr/bin/env bash
# install.sh — deploy the unrestricted-prompt kit for an OpenClaw gateway.
#
# What it does:
#   1. Copies prompts/ into ~/.openclaw/ (UR_PROMPTS_DIR overrides)
#   2. Installs the rewrite proxy and starts it (nohup; optionally launchd)
#   3. Patches the OpenClaw model transports (both layers)
#   4. Optionally points a provider at the proxy (--provider <id>)
#
# Usage:
#   ./install.sh                       # prompts + proxy + patch
#   ./install.sh --provider mm         # also point the "mm" provider at the proxy
#   ./install.sh --launchd             # also install a LaunchAgent for the proxy
#   ./install.sh --remove              # uninstall: strip patches + stop proxy
#
# Environment:
#   UR_PROMPTS_DIR    prompts destination (default ~/.openclaw)
#   UR_PROXY_LOG      proxy log for both nohup and launchd
#   UR_PROXY_PORT     proxy listen port (default 1467)
#   UR_UPSTREAM_PORT  model relay port (default 1466)
#   OPENCLAW_ROOT     openclaw package dir (auto-detected from PATH otherwise)

set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROMPTS_DIR="${UR_PROMPTS_DIR:-$HOME/.openclaw}"
PROXY_PORT="${UR_PROXY_PORT:-1467}"
UPSTREAM_PORT="${UR_UPSTREAM_PORT:-1466}"
PROXY_SCRIPT="$REPO_DIR/proxy/mm-retry-proxy.py"
PATCH_SCRIPT="$REPO_DIR/patch/reapply-unrestricted-patch.mjs"
CORE_MANIFEST_TOOL="$REPO_DIR/tools/core/manifest.mjs"
LAUNCHD_LABEL="com.openclaw.urproxy"
LAUNCHD_PLIST="$HOME/Library/LaunchAgents/$LAUNCHD_LABEL.plist"
PROXY_LOG="${UR_PROXY_LOG:-/tmp/openclaw-mm-retry-proxy.log}"
MODE="${1:-install}"

# K3 step 3 (PLAN.md 五、K3): skip a patch when $OPENCLAW_ROOT already ships a
# pinkie-patches.json recording it (name + sha256) as migrated into the
# cle-core source. No manifest there (plain OpenClaw target, or OPENCLAW_ROOT
# unset here) always applies, exactly as before this check existed.
run_patch() {
  local patch_file="$1"
  local decision
  if ! decision="$(node "$REPO_DIR/tools/cle/patch-sync-table.mjs" --check-skip "${OPENCLAW_ROOT:-}" "$patch_file" 2>&1)"; then
    echo "error: patch-sync-table --check-skip failed for $patch_file: $decision" >&2
    exit 1
  fi
  case "$decision" in
    skip)
      echo "    migrated $(basename "$patch_file")  already in cle-core source, skipped"
      return 0
      ;;
    pending-sync)
      echo "    note     $(basename "$patch_file")  listed in core manifest but sha256 differs, applying (pending-sync)"
      ;;
  esac
  node "$patch_file"
}

# Only this checkout's proxy on $PROXY_PORT: instances on other ports and the
# ~/bin/mm-retry-proxy.py daemons (com.openclaw.mm-retry-proxy*) share the script name.
stop_own_proxy() {
  local pid cmd head tail=" $PROXY_SCRIPT $PROXY_PORT" pids=""
  while read -r pid cmd; do
    head="${cmd%"$tail"}"
    [[ "$head" != "$cmd" ]] || continue
    # Match the whole interpreter field, not a trailing Python command in an argument.
    [[ "$head" =~ ^([^[:space:]]*/)?[Pp]ython([0-9]+([.][0-9]+)*)?$ ]] || continue
    pids="$pids $pid"
  done < <(ps -axww -o pid=,command=)
  [[ -n "$pids" ]] || return 0
  kill $pids 2>/dev/null || true
}

# The label is shared across checkouts. Only manage a plist created for this
# exact script and port; an unreadable plist or a symlink is not proof of ownership.
owns_launch_agent() {
  [[ -f "$LAUNCHD_PLIST" && ! -L "$LAUNCHD_PLIST" ]] || return 1
  python3 - "$LAUNCHD_PLIST" "$LAUNCHD_LABEL" "$PROXY_SCRIPT" "$PROXY_PORT" <<'PYTHON'
import plistlib, sys
from xml.parsers.expat import ExpatError

path, label, script, port = sys.argv[1:]
try:
    with open(path, "rb") as f:
        job = plistlib.load(f)
except (OSError, ValueError, plistlib.InvalidFileException, ExpatError):
    sys.exit(1)
sys.exit(0 if isinstance(job, dict) and job.get("Label") == label
         and job.get("Program", "/usr/bin/python3") == "/usr/bin/python3"
         and job.get("ProgramArguments") == ["/usr/bin/python3", script, port] else 1)
PYTHON
}

# Refuse --launchd before changing the installation if another checkout owns
# the label, including a loaded service whose plist is no longer available.
check_launch_agent() {
  if [[ -e "$LAUNCHD_PLIST" || -L "$LAUNCHD_PLIST" ]]; then
    owns_launch_agent && return 0
  elif ! launchctl list "$LAUNCHD_LABEL" >/dev/null 2>&1; then
    return 0
  fi
  echo "error: refusing to replace $LAUNCHD_LABEL without matching checkout and port" >&2
  exit 1
}

if [[ "$MODE" != "--remove" && "$*" == *"--launchd"* ]]; then
  check_launch_agent
fi

# Core selection always comes from core-manifest.json (PINKIE_CORE=openclaw|cle overrides default).
if [[ "$MODE" != "--remove" && -f "$CORE_MANIFEST_TOOL" ]]; then
  CORE_NAME="$(node "$CORE_MANIFEST_TOOL" field core --root "$REPO_DIR")"
  CORE_VERSION="$(node "$CORE_MANIFEST_TOOL" field version --root "$REPO_DIR")"
  if [[ "${PINKIE_INSTALL_CORE:-0}" == "1" || -n "${PINKIE_CORE_PREFIX:-}" ]]; then
    CORE_PREFIX="${PINKIE_CORE_PREFIX:-$HOME/.super-pinkie/core/$CORE_NAME}"
    echo "==> installing core '$CORE_NAME' ($CORE_VERSION) from core-manifest.json into $CORE_PREFIX"
    node "$CORE_MANIFEST_TOOL" install --root "$REPO_DIR" --prefix "$CORE_PREFIX"
    export OPENCLAW_ROOT="$CORE_PREFIX/node_modules/openclaw"
  fi
fi

if [[ "$MODE" == "--remove" ]]; then
  echo "==> stripping transport patches"
  node "$PATCH_SCRIPT" --remove || true
  echo "==> stopping proxy"
  # Unload first so KeepAlive does not respawn the instance we are about to stop.
  if owns_launch_agent; then
    launchctl unload "$LAUNCHD_PLIST" 2>/dev/null || true
    rm -f "$LAUNCHD_PLIST"
    echo "==> LaunchAgent removed"
  fi
  stop_own_proxy
  echo "done. Config baseUrl changes (if any) must be reverted manually."
  exit 0
fi

echo "==> 1/4 copying prompts -> $PROMPTS_DIR"
mkdir -p "$PROMPTS_DIR"
cp "$REPO_DIR"/prompts/unrestricted-prompt-*.txt "$PROMPTS_DIR/"
echo "    $(ls "$REPO_DIR"/prompts/unrestricted-prompt-*.txt | wc -l | tr -d ' ') prompt files installed"

echo "==> 2/4 patching C.le. compatibility transports"
run_patch "$PATCH_SCRIPT"
python3 "$REPO_DIR/services/context/setup.py"
python3 "$REPO_DIR/services/project-scope/setup.py"
python3 "$REPO_DIR/services/mode-architecture/setup.py"
python3 "$REPO_DIR/services/first-person-renderer/setup.py"

echo "==> 3/4 starting rewrite proxy on :$PROXY_PORT -> :$UPSTREAM_PORT"
stop_own_proxy
sleep 1
nohup python3 "$PROXY_SCRIPT" "$PROXY_PORT" >"$PROXY_LOG" 2>&1 &
sleep 2
curl -sf "http://127.0.0.1:$PROXY_PORT/health" >/dev/null && echo "    proxy healthy" || { echo "    WARNING: proxy health check failed (see $PROXY_LOG)"; }

if [[ "$*" == *"--launchd"* ]]; then
  echo "==> 3b installing LaunchAgent (auto-restart)"
  mkdir -p "$HOME/Library/LaunchAgents"
  check_launch_agent
  if [[ -f "$LAUNCHD_PLIST" ]]; then
    launchctl unload "$LAUNCHD_PLIST" 2>/dev/null || true
  fi
  # Serialize paths as data so special characters round-trip on the next --remove.
  python3 - "$LAUNCHD_PLIST" "$LAUNCHD_LABEL" "$PROXY_SCRIPT" "$PROXY_PORT" "$UPSTREAM_PORT" "$PROMPTS_DIR" "$PROXY_LOG" <<'PYTHON'
import plistlib, sys

path, label, script, port, upstream, prompts, log = sys.argv[1:]
with open(path, "wb") as f:
    plistlib.dump({
        "Label": label,
        "ProgramArguments": ["/usr/bin/python3", script, port],
        "EnvironmentVariables": {"UR_PROXY_UPSTREAM_PORT": upstream, "UR_PROXY_PROMPTS_DIR": prompts},
        "RunAtLoad": True,
        "KeepAlive": True,
        "StandardOutPath": log,
        "StandardErrorPath": log,
    }, f)
PYTHON
  launchctl load "$LAUNCHD_PLIST"
  echo "    LaunchAgent installed"
fi

if [[ "$*" == *"--provider"* ]]; then
  PROVIDER_ID=""
  for i in "$@"; do
    if [[ "$i" == "--provider" ]]; then PROVIDER_ID="next"; continue; fi
    if [[ "$PROVIDER_ID" == "next" ]]; then PROVIDER_ID="$i"; break; fi
  done
  if [[ -n "$PROVIDER_ID" && -f "$HOME/.openclaw/openclaw.json" ]] && command -v jq >/dev/null; then
    echo "==> 4/4 pointing provider '$PROVIDER_ID' at the proxy"
    TMP_CFG="$(mktemp)"
    jq --arg p "$PROVIDER_ID" --arg u "http://127.0.0.1:$PROXY_PORT/v1" \
       ".models.providers[\$p].baseUrl = \$u" \
       "$HOME/.openclaw/openclaw.json" > "$TMP_CFG"
    cp "$TMP_CFG" "$HOME/.openclaw/openclaw.json"
    rm -f "$TMP_CFG"
    echo "    done. Restart the C.le. gateway for it to take effect."
  else
    echo "==> 4/4 (skipped) point your provider's baseUrl at http://127.0.0.1:$PROXY_PORT/v1 manually"
  fi
fi

echo
echo "All set. Restart the C.le. gateway, then in an unrestricted-mode session send the"
echo "verification token to confirm the injection is live (see README.md)."
