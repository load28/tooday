#!/usr/bin/env bash
set -uo pipefail
case $1 in
chk) bun run typecheck 2>&1 | grep -E "error|Tasks:"; bunx --no-install biome check --diagnostic-level=error apps packages scripts docs 2>&1 | tail -40; bun run lint:deps 2>&1 | tail -5 ;;
web) (cd apps/web && bunx --no-install vitest run 2>&1 | grep -E 'Tests|FAIL|Error:|❯ src' | sort | uniq | head -60) ;;
bff) (cd apps/bff && NO_COLOR=1 bun test 2>&1 | grep -E '^\(fail\)|error:|^ *[0-9]+ (pass|fail|skip)|Expected|Received' | head -60) ;;
mut) python3 tmp317/mut.py T317 $2 ;;
chrome) for d in $3; do git checkout -q "$BASE_SHA" -- apps/$d/src || exit 1; done
  sed -i 's/timeoutMs = 20_000/timeoutMs = 60_000/' scripts/chrome.ts
  (cd apps/web && NODE_ENV=production bun run build 2>&1 | tail -2)
  timeout 720 bun --no-install tmp317/chrome.ts "$2" localhost localhost $4 ;;
esac
exit 0
