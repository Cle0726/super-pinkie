#!/usr/bin/env bash
# CI 里跑卡顿自测：量出变卡就把「犯了哪条、怎么改」写进 PR 并判不过；量不成只提醒，不拦。
set -uo pipefail
report="${RUNNER_TEMP:-/tmp}/no-lag.md"
rm -f "$report"
timeout 420 node "$(dirname "$0")/lag-check.mjs" --report "$report" "$@"
code=$?
[ -f "$report" ] && cat "$report" >> "${GITHUB_STEP_SUMMARY:-/dev/null}"

# PR 里只留一条，每次覆盖它；从没卡过的 PR 不留言。
say() {
  [ -n "${PR:-}" ] || return 0
  local mark='<!-- pinkie-no-lag -->' old
  old="$(gh api --paginate "repos/$GITHUB_REPOSITORY/issues/$PR/comments?per_page=100" --jq ".[] | select(.body | startswith(\"$mark\")) | .id" | head -n 1)"
  { echo "$mark"; cat "$report"; } > "$report.comment"
  if [ -n "$old" ]; then gh api -X PATCH "repos/$GITHUB_REPOSITORY/issues/comments/$old" -F "body=@$report.comment" > /dev/null
  elif [ "$1" = always ]; then gh api "repos/$GITHUB_REPOSITORY/issues/$PR/comments" -F "body=@$report.comment" > /dev/null
  fi
}

case "$code" in
  0) say update || true ;;
  1) say always || echo '::warning::没能把结果写进 PR，请看本次运行的说明。'
     echo '::error title=变卡了::犯了哪条、怎么改，见 PR 里的说明和 docs/NO-LAG.md'
     exit 1 ;;
  *) echo "::warning title=这次没量成::卡顿自测没有跑完（退出码 $code），不拦合并。" ;;
esac
