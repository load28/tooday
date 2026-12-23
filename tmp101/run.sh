#!/usr/bin/env bash
set -uo pipefail
ap() { for d in "$@"; do git apply --index tmp101/$d.diff || exit 1; done; }
web() { (cd apps/web && timeout 200 bunx --no-install vitest run "$@" 2>&1 | grep -E 'Tests|FAIL|Error:|❯ src' | sort | uniq | head -60); }
probe() { rm -f /tmp/out.txt; cp tmp101/$1.test.ts apps/web/src/entities/task/tmp101.test.ts; web src/entities/task/tmp101.test.ts; rm apps/web/src/entities/task/tmp101.test.ts; head -c 60000 /tmp/out.txt; }
checks() { bun run typecheck 2>&1 | grep -E "error|Tasks:"; bunx --no-install biome check --diagnostic-level=error apps packages scripts 2>&1 | tail -40; bun run lint:deps 2>&1 | grep -E "✘|error"; }
source tmp101/jobs.sh
exit 0
