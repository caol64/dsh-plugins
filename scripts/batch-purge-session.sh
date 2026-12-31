#!/usr/bin/env bash
set -euo pipefail

PURGE_SCRIPT="./scripts/dsh-session-purge.sh"

if [[ ! -x "$PURGE_SCRIPT" ]]; then
  echo "错误: 找不到可执行的清理脚本: $PURGE_SCRIPT" >&2
  exit 1
fi

SESSIONS=(
  session-5ff7b901-28f4-4e87-b0fa-18f064541bf4
)

total="${#SESSIONS[@]}"
ok=0
failed=0
failed_ids=()

for i in "${!SESSIONS[@]}"; do
  sid="${SESSIONS[$i]}"
  idx=$((i + 1))
  echo "[$idx/$total] 正在清理: $sid"
  if "$PURGE_SCRIPT" "$sid" --yes; then
    ok=$((ok + 1))
  else
    echo "警告: 清理失败: $sid" >&2
    failed=$((failed + 1))
    failed_ids+=("$sid")
  fi
done

echo "完成: 成功 $ok/$total, 失败 $failed/$total"
if (( failed > 0 )); then
  printf '失败列表:\n  %s\n' "${failed_ids[@]}" >&2
  exit 1
fi
