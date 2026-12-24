#!/usr/bin/env bash
set -uo pipefail
case $1 in
fmt) bunx --no-install biome check --write --diagnostic-level=error . 2>&1 | tail -60; bun run typecheck 2>&1 | grep -E "error|Tasks:|Failed"; bun run lint:deps 2>&1 | grep -E "✘|error|✔"; git add -A apps scripts packages docs; echo "@@DIFF"; git diff --cached ;;
web) shift; (cd apps/web && NO_COLOR=1 timeout 600 bunx --no-install vitest run "$@" 2>&1 | grep -E 'Tests  |Test Files|FAIL|Error:|❯ src|^ *[0-9]+\|' | awk '!x[$0]++' | head -120) ;;
bff) (cd apps/bff && NO_COLOR=1 bun test ./src/modules/task/adapters/create.test.ts 2>&1 | tail -30) ;;
screens) NO_COLOR=1 timeout 600 bun test ./scripts/signed-in-screens.test.ts 2>&1 | grep -aE '^\((pass|fail)\)|error:|^ *[0-9]+ (pass|fail)|Expected|Received' ;;
mut) shift; timeout 1000 python3 tmp358/mut.py "$@" ;;
sh) shift; bash tmp358/"$@" ;;
probe) python3 tmp358/probe.py ;;
mut2) shift; python3 - "$@" <<P
import sys; sys.path.insert(0,"tmp358"); import muts
muts.MUTANTS=[m for m in muts.MUTANTS if "다시 돌림" in m[0] or "대조" in m[0]]
sys.argv=["x","0/1"]; exec(open("tmp358/mut.py").read())
P
;;
esac
exit 0
