#!/usr/bin/env bash
set -uo pipefail
ap() { for d in "$@"; do [ $d = main ] || git apply --index tmp106/$d.diff || exit 1; done; }
web() { (cd apps/web && timeout 240 bunx --no-install vitest run "$@" 2>&1 | grep -E 'Tests|FAIL|Error:|❯ src' | sort | uniq | head -60); }
bffall() { (cd apps/bff && NO_COLOR=1 timeout 400 bun test "$@" 2>&1 | grep -E '^\(fail\)|error:|^ *[0-9]+ (pass|fail)|Expected|Received' | head -60); }
checks() { bun run typecheck 2>&1 | grep -E "error|Tasks:"; bunx --no-install biome check --diagnostic-level=error apps packages scripts 2>&1 | tail -60; bun run lint:deps 2>&1 | grep -E "✘|error"; }
buildweb() { (cd apps/web && NODE_ENV=production bun run build 2>&1 | tail -2); }
source tmp106/jobs.sh
exit 0
