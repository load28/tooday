#!/usr/bin/env bash
set -uo pipefail
show() { echo "=== $1 (exit $2)"; }
cp tmp96/monopoly3.txt apps/bff/src/tmp-monopoly.test.ts
(cd apps/bff && bun test src/tmp-monopoly.test.ts > /tmp/m.log 2>&1); grep RESULT /tmp/m.log; echo "^ old"
git apply tmp96/T284.diff || exit 1
(cd apps/bff && bun test src/tmp-monopoly.test.ts > /tmp/m.log 2>&1); grep RESULT /tmp/m.log; echo "^ new"
rm apps/bff/src/tmp-monopoly.test.ts
bunx biome check apps packages; show biome $?
(cd apps/bff && bunx tsc --noEmit); show typecheck $?
bun run lint:deps > /tmp/deps.log 2>&1; c=$?; tail -5 /tmp/deps.log; show deps $c
scripts/ci/bff-test-no-skip.sh > /tmp/bff.log 2>&1; c=$?; grep -E '^\(fail\)|^bff:' /tmp/bff.log; show bff $c
PYTHONPATH=tmp96 python3 tmp96/T284-mutations.py
