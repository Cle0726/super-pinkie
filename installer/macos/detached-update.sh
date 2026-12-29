#!/usr/bin/env bash
# Runs outside the App bundle so a gateway restart or App replacement cannot
# strand the update halfway through. The launcher copies this file into the
# external SuperPinkie state directory before starting it.
set -eu

CURRENT_PID="${1:-0}"
APP_PATH="${2:-/Applications/超級碧琪.app}"
STATE_ROOT="${PINKIE_STATE_ROOT:-$HOME/Library/Application Support/SuperPinkie}"
CONFIG_FILE="${PINKIE_CONFIG_ROOT:-$HOME/.config/super-pinkie}/install.env"
MANAGED_REPO="$STATE_ROOT/repository"
LOG_DIR="$STATE_ROOT/logs"
LOG_FILE="$LOG_DIR/updater.log"
LOCK_DIR="$STATE_ROOT/updates/manual-update.lock"

mkdir -p "$LOG_DIR" "$STATE_ROOT/updates"
exec >>"$LOG_FILE" 2>&1

notify() {
  local message="$1"
  /usr/bin/osascript -e "display notification \"${message//\"/\\\"}\" with title \"Super Pinkie\"" >/dev/null 2>&1 || true
}

# The progress card is a second process started by the App before it exits.
# It reads this file. Missing file means the card was not started; never fail the update for that.
progress_status() {
  local file="${PINKIE_UPDATE_PROGRESS_FILE:-}"
  [[ -n "$file" ]] || return 0
  printf '{"step":%s,"total":5,"text":"%s","state":"%s"}\n' "$1" "$2" "${3:-running}" > "$file" 2>/dev/null || true
}

# While the App is being swapped the old copy sits next to it under this name.
PREVIOUS_APP=""
restore_previous_app() {
  if [[ -n "$PREVIOUS_APP" && -d "$PREVIOUS_APP" ]]; then
    rm -rf "$APP_PATH"
    mv "$PREVIOUS_APP" "$APP_PATH" || return 1
  fi
  PREVIOUS_APP=""
}

reopen_app() {
  if [[ -d "$APP_PATH" ]]; then
    /usr/bin/open "$APP_PATH" >/dev/null 2>&1 || true
  elif [[ -n "${ORIGINAL_APP_PATH:-}" && -d "$ORIGINAL_APP_PATH" ]]; then
    /usr/bin/open "$ORIGINAL_APP_PATH" >/dev/null 2>&1 || true
  fi
}

# `/Applications` is normally owned by an administrator.  A standard macOS
# account can still run that shared App, but cannot replace it during an
# update.  Never make the update depend on another account's credentials:
# transparently move that account onto its own writable copy instead.  Its
# OpenClaw profile, cache, logs and update checkout already live below $HOME,
# so no user data is shared or overwritten.
resolve_update_app_path() {
  local shared_parent
  shared_parent="$(dirname "$APP_PATH")"
  if [[ -w "$shared_parent" ]]; then
    printf '%s\n' "$APP_PATH"
    return 0
  fi
  local user_root="$HOME/Applications"
  mkdir -p "$user_root"
  if [[ ! -w "$user_root" ]]; then
    echo "neither shared nor per-user Applications directory is writable" >&2
    return 1
  fi
  printf '%s/超級碧琪.app\n' "$user_root"
}

ORIGINAL_APP_PATH="$APP_PATH"
if ! APP_PATH="$(resolve_update_app_path)"; then
  echo "no writable App destination for this macOS user"
  notify "没有可写入的应用程序目录，本次没有更新"
  APP_PATH="$ORIGINAL_APP_PATH"
  reopen_app
  exit 1
fi
if [[ "$APP_PATH" != "$ORIGINAL_APP_PATH" ]]; then
  echo "shared App is not writable; installing this user's copy at $APP_PATH"
fi

gateway_listener_pids() {
  /usr/sbin/lsof -nP -a -iTCP:18789 -sTCP:LISTEN -Fp 2>/dev/null \
    | sed -n 's/^p//p' | sort -u
}

gateway_executable_identity() {
  local pid="$1"
  # The first txt vnode is the process executable. Device + inode distinguish
  # an old process from a new App binary installed at the exact same pathname.
  /usr/sbin/lsof -nP -a -p "$pid" -d txt -FDin 2>/dev/null | awk '
    /^f/ { if (started) exit; started=1; next }
    started && /^D/ { device=substr($0,2); next }
    started && /^i/ { inode=substr($0,2); next }
    started && /^n/ { print device "|" inode "|" substr($0,2); exit }
  '
}

gateway_listener_matches_identity() {
  local pid="$1" expected="$2"
  [[ "$(gateway_executable_identity "$pid")" == "$expected" ]] || return 1
  gateway_listener_pids | grep -qx "$pid"
}

stop_exact_clekk_gateway() {
  local pid identity executable deadline remaining=""
  while IFS= read -r pid; do
    [[ "$pid" =~ ^[0-9]+$ ]] && (( pid > 1 )) || continue
    identity="$(gateway_executable_identity "$pid")"
    executable="${identity#*|}"
    executable="${executable#*|}"
    # Never signal a process merely because it owns port 18789. This exact
    # private bundle layout proves that it is a CLE Kk/SuperPinkie gateway.
    case "$executable" in
      *.app/Contents/Resources/SuperPinkie/runtime/bin/node) ;;
      *)
        echo "refusing to stop non-CLE-Kk listener pid=$pid executable=$executable"
        return 1
        ;;
    esac
    gateway_listener_matches_identity "$pid" "$identity" || continue
    echo "stopping exact CLE Kk gateway pid=$pid identity=$identity"
    kill -TERM "$pid" 2>/dev/null || return 1
    deadline=$((SECONDS + 8))
    while gateway_listener_matches_identity "$pid" "$identity"; do
      (( SECONDS < deadline )) || break
      sleep 0.1
    done
    if gateway_listener_matches_identity "$pid" "$identity"; then
      # Revalidate the mapped vnode immediately before the hard stop, so PID
      # reuse or a new process at the same path can never be killed by mistake.
      kill -KILL "$pid" 2>/dev/null || return 1
      deadline=$((SECONDS + 3))
      while gateway_listener_matches_identity "$pid" "$identity"; do
        (( SECONDS < deadline )) || break
        sleep 0.1
      done
    fi
    gateway_listener_matches_identity "$pid" "$identity" && return 1
  done < <(gateway_listener_pids)

  remaining="$(gateway_listener_pids)"
  [[ -z "$remaining" ]]
}

cleanup() {
  rmdir "$LOCK_DIR" >/dev/null 2>&1 || true
}

if ! mkdir "$LOCK_DIR" 2>/dev/null; then
  echo "$(date '+%F %T') another manual update is already running"
  notify "已经有一个更新任务在运行"
  reopen_app
  exit 0
fi
trap cleanup EXIT
trap 'restore_previous_app || true; notify "更新已中断，正在打开现有版本"; reopen_app; exit 1' HUP INT TERM

echo "$(date '+%F %T') detached update started; old pid=$CURRENT_PID app=$APP_PATH"

# The native launcher exits immediately after spawning us. Waiting here keeps
# the old bundle and its managed gateway out of the replacement transaction.
deadline=$((SECONDS + 120))
while [[ "$CURRENT_PID" =~ ^[0-9]+$ ]] && (( CURRENT_PID > 1 )) && kill -0 "$CURRENT_PID" 2>/dev/null; do
  if (( SECONDS >= deadline )); then
    echo "old App did not exit before timeout"
    notify "旧版没有安全退出，本次没有更新"
    reopen_app
    exit 1
  fi
  sleep 0.25
done

# The gateway is intentionally detached from the native App during ordinary
# relaunches. Stop it only when replacing this exact App copy.  A standard
# account installing its own copy must not signal a gateway owned by the shared
# /Applications bundle or another macOS account.
if [[ "$APP_PATH" == "$ORIGINAL_APP_PATH" ]] && ! stop_exact_clekk_gateway; then
  echo "gateway could not be stopped without risking another process"
  notify "旧网关无法安全停止，本次没有更新"
  reopen_app
  exit 1
fi

# The plain menu entry on a release build uses the same signed package as the
# dialog: stage it here, then continue as a prepared update.
release_root="$ORIGINAL_APP_PATH/Contents/Resources/SuperPinkie"
if [[ "${3:-}" != "--prepared" ]] && grep -Eq '"guard": *true' "$release_root/build-info.json" 2>/dev/null; then
  worker="$release_root/installer/macos/stage-git-update.py"
  progress_status 2 "正在下载新版本" || true
  if ! "${PINKIE_PYTHON_BIN:-/usr/bin/python3}" "$worker" prepare; then
    echo "package staging failed"
    notify "更新没有下载完成，旧版没有被改动"
    progress_status 2 "这次没有装上" failed || true
    reopen_app
    exit 1
  fi
  if [[ ! -f "$STATE_ROOT/updates/prepared-git.json" ]]; then
    echo "already on the latest release"
    notify "已经是最新版"
    progress_status 5 "已经是最新版" done || true
    reopen_app
    exit 0
  fi
  set -- "$CURRENT_PID" "$ORIGINAL_APP_PATH" --prepared "$worker"
fi

# New dialog: the source was fetched while the App was still open. The worker
# rechecks the exact repo, branch, old HEAD and staged commit before advancing
# anything, so a checkout edited during the download cannot be overwritten.
# A release build is replaced as a whole. The new copy is moved next to the old
# one and checked there first, so the swap itself is two renames.
install_package() {
  local staged="$1" incoming
  incoming="$(dirname "$APP_PATH")/.pinkie-incoming-$$.app"
  if ! mv "$staged" "$incoming" || ! /usr/bin/codesign --verify --deep --strict "$incoming"; then
    rm -rf "$incoming"
    return 1
  fi
  if [[ -d "$APP_PATH" ]]; then
    PREVIOUS_APP="$(dirname "$APP_PATH")/.pinkie-previous-$$.app"
    if ! mv "$APP_PATH" "$PREVIOUS_APP"; then
      PREVIOUS_APP=""
      rm -rf "$incoming"
      return 1
    fi
  fi
  if ! mv "$incoming" "$APP_PATH" || ! /usr/bin/codesign --verify --deep --strict "$APP_PATH"; then
    rm -rf "$incoming" "$APP_PATH"
    return 1
  fi
  retire_checkout_jobs
  rm -rf "$PREVIOUS_APP"
  PREVIOUS_APP=""
  case "$(dirname "$staged")" in
    "$STATE_ROOT"/updates/pinkie-package-*) rm -rf "$(dirname "$staged")" ;;
  esac
}

# Earlier source-based updates registered login jobs that run scripts from the
# old checkout. The first would paint the old UI over this App, the second would
# keep an old voice server on its port. The App ships both itself.
retire_checkout_jobs() {
  local label script plist backup
  backup="$STATE_ROOT/backups/checkout-launchagents-$(date +%Y%m%d-%H%M%S)"
  for label in com.super-pinkie.reapply com.super-pinkie.tts; do
    script="installer/macos/apply-theme.sh"
    [[ "$label" != *.tts ]] || script="services/tts/edge_tts_server.py"
    plist="$HOME/Library/LaunchAgents/$label.plist"
    if [[ -f "$plist" && ! -L "$plist" ]] && grep -Fq "$script" "$plist"; then
      /bin/launchctl bootout "gui/$(id -u)/$label" >/dev/null 2>&1 || true
      mkdir -p "$backup" && mv "$plist" "$backup/" || true
    fi
  done
}

if [[ "${3:-}" == "--prepared" ]]; then
  worker="${4:-}"
  python="${PINKIE_PYTHON_BIN:-/usr/bin/python3}"
  progress_status 4 "正在换上新版本" || true
  if [[ ! -f "$worker" ]] || ! prepared_result="$("$python" "$worker" apply)"; then
    echo "prepared update validation failed"
    notify "暂存更新已变化，本次没有安装；请重新打开更新窗口"
    progress_status 4 "这次没有装上" failed || true
    reopen_app
    exit 1
  fi
  PACKAGE_PATH="$(printf '%s' "$prepared_result" | "$python" -c 'import json,sys; v=json.load(sys.stdin)["value"]; print(v["app"] if v.get("kind")=="package" else "")')"
  if [[ -n "$PACKAGE_PATH" ]]; then
    if install_package "$PACKAGE_PATH"; then
      echo "$(date '+%F %T') package update completed"
      notify "更新完成，正在重新打开"
      progress_status 5 "正在打开新版本" done || true
      reopen_app
      exit 0
    fi
    echo "$(date '+%F %T') package swap failed; previous App kept"
    restore_previous_app || true
    notify "更新失败，已保留或恢复旧版"
    progress_status 5 "这次没有装上" failed || true
    reopen_app
    exit 1
  fi
  REPO="$(printf '%s' "$prepared_result" | "$python" -c 'import json,sys; print(json.load(sys.stdin)["value"]["repo"])')"
  if [[ -z "$REPO" || ! -x "$REPO/install-full.sh" ]]; then
    echo "prepared installer missing"
    notify "更新文件不完整，旧版没有被改动"
    reopen_app
    exit 1
  fi
  PROVIDER=""
  if [[ -f "$CONFIG_FILE" ]]; then
    # Same trusted local install configuration as the legacy updater below.
    # shellcheck disable=SC1090
    source "$CONFIG_FILE"
    PROVIDER="${PINKIE_PROVIDER:-}"
  fi
  if { [[ -n "$PROVIDER" ]] && PINKIE_APP_ROOT="$(dirname "$APP_PATH")" "$REPO/install-full.sh" --provider "$PROVIDER"; } || \
     { [[ -z "$PROVIDER" ]] && PINKIE_APP_ROOT="$(dirname "$APP_PATH")" "$REPO/install-full.sh"; }; then
    echo "$(date '+%F %T') prepared update completed"
    notify "更新完成，正在重新打开"
    progress_status 5 "正在打开新版本" done || true
    reopen_app
    exit 0
  fi
  echo "$(date '+%F %T') installer failed; install-full.sh handled App rollback"
  notify "更新失败，已保留或恢复旧版"
  progress_status 5 "这次没有装上" failed || true
  reopen_app
  exit 1
fi

REPO=""
if [[ -f "$CONFIG_FILE" ]]; then
  # install.env is generated by install-full.sh and contains shell-escaped
  # local paths only. Keep using an existing source checkout when available.
  # shellcheck disable=SC1090
  source "$CONFIG_FILE"
  if [[ -n "${PINKIE_REPO:-}" && -d "$PINKIE_REPO/.git" && -x "$PINKIE_REPO/update-full.sh" ]]; then
    REPO="$PINKIE_REPO"
  fi
fi

if [[ -z "$REPO" ]]; then
  REPO="$MANAGED_REPO"
  if [[ ! -d "$REPO/.git" ]]; then
    DOWNLOAD_DIR="$(mktemp -d "$STATE_ROOT/repository-download.XXXXXX")"
    if ! git clone --branch main --single-branch https://github.com/Cle0726/super-pinkie.git "$DOWNLOAD_DIR"; then
      echo "clone failed"
      notify "更新下载失败，旧版没有被改动"
      reopen_app
      exit 1
    fi
    if [[ -e "$REPO" ]]; then
      mv "$REPO" "$DOWNLOAD_DIR.previous"
    fi
    mv "$DOWNLOAD_DIR" "$REPO"
  fi
fi

progress_status 2 "正在拉取新版本" || true
branch="$(git -C "$REPO" branch --show-current 2>/dev/null || true)"
branch="${branch:-main}"
if ! git -C "$REPO" fetch --tags origin || ! git -C "$REPO" pull --ff-only origin "$branch"; then
  echo "git fast-forward failed for $REPO"
  notify "Git 拉取没有完成，旧版没有被改动"
  progress_status 2 "这次没有装上" failed || true
  reopen_app
  exit 1
fi

progress_status 3 "正在打包新版本" || true
if PINKIE_APP_ROOT="$(dirname "$APP_PATH")" "$REPO/update-full.sh"; then
  echo "$(date '+%F %T') detached update completed"
  notify "更新完成，正在重新打开"
  progress_status 5 "正在打开新版本" done || true
  reopen_app
  exit 0
fi

echo "$(date '+%F %T') installer failed; install-full.sh handled App rollback"
notify "更新失败，已保留或恢复旧版"
progress_status 5 "这次没有装上" failed || true
reopen_app
exit 1
