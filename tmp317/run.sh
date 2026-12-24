#!/usr/bin/env bash
set -uo pipefail
case $1 in
chk) bun run typecheck 2>&1 | grep -E "error|Tasks:"; bunx --no-install biome check --diagnostic-level=error apps packages scripts docs 2>&1 | tail -40 ;;
bff) for i in 1 2 3 4 5; do (cd apps/bff && NO_COLOR=1 bun test src/modules/task src/app.test.ts 2>&1 | grep -E '^\(fail\)|error:|^ *[0-9]+ (pass|fail|skip)|Expected|Received' | head -30); done ;;
mut) python3 tmp317/mut.py T317 $2 ;;
esac
exit 0
