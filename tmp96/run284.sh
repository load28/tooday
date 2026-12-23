#!/usr/bin/env bash
set -uo pipefail
show() { echo "=== $1 (exit $2)"; }
git apply tmp96/T284.diff || exit 1
bunx biome check apps packages; show biome $?
(cd apps/bff && bunx tsc --noEmit); show typecheck $?
(cd apps/bff && bun test src/platform/db/user-write-turns.test.ts); show unit $?
bun run lint:deps > /tmp/deps.log 2>&1; show deps $?
scripts/ci/bff-test-no-skip.sh > /tmp/bff.log 2>&1; c=$?; grep -E '^\(fail\)|^bff:' /tmp/bff.log; show bff $c
PYTHONPATH=tmp96 python3 tmp96/T284-mutations.py
