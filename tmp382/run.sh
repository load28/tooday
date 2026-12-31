#!/usr/bin/env bash
set -uo pipefail
export PATH=$PWD/node_modules/.bin:$PWD/apps/web/node_modules/.bin:$PWD/apps/bff/node_modules/.bin:$PATH NO_COLOR=1
D=tmp382/fix.diff
case $1 in
check) biome check --diagnostic-level=error apps packages scripts 2>&1 | tail -60; bun run typecheck 2>&1 | grep -E 'error|Tasks:'; bun run lint:deps 2>&1 | tail -4 ;;
bff) (cd apps/bff && timeout 900 bun test src 2>&1 | grep -aE '^\(fail\)|error:|^ *[0-9]+ (pass|fail|skip)|Expected|Received' | head -60) ;;
web) (cd apps/web && timeout 700 vitest run 2>&1 | grep -E 'Tests|FAIL|Error:' | sort | uniq | head -40) ;;
mut) timeout 1000 python3 tmp382/mut_run.py T382 $2 ;;
sse) export MODE=$2 LIMIT=$3 VARIANT=$4 TABS=$5
  case $4 in main|newbff) git apply -R $D ;; esac
  (cd apps/web && NODE_ENV=production bun run build > /tmp/b 2>&1 || tail -20 /tmp/b)
  case $4 in newbff) git apply $D ;; newweb) git apply -R $D ;; esac
  timeout 900 bun test ./tmp382/sse.test.ts 2>&1 | grep -E 'SSE|rror|fail' | head -40 ;;
esac
exit 0
