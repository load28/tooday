#!/usr/bin/env bash
set -uo pipefail
ap() { for d in ${1//+/ }; do [ $d = main ] || git apply --index tmp110/$d.diff || exit 1; done; }
case $1 in
chk) ap $2; bun run typecheck 2>&1 | grep -E "error|Tasks:"; bunx --no-install biome check --diagnostic-level=error apps packages scripts 2>&1 | tail -60; bun run lint:deps 2>&1 | grep -E "✘|error" ;;
bff) ap $2; shift 2; (cd apps/bff && NO_COLOR=1 timeout 400 bun test "$@" 2>&1 | grep -E '^\(fail\)|error:|^ *[0-9]+ (pass|fail)|Expected|Received' | head -80) ;;
web) ap $2; shift 2; (cd apps/web && timeout 400 bunx --no-install vitest run "$@" 2>&1 | grep -E 'Tests|FAIL|Error:|❯ src' | sort | uniq | head -60) ;;
mut) ap $2; timeout 780 python3 tmp110/mut.py ${4:-$2} ${3:-0/1} ;;
src) cd $(readlink -f apps/bff/node_modules/$2); shift 2; bash -c "$*" ;;
esac
exit 0
