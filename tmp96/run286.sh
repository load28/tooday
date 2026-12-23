#!/usr/bin/env bash
set -uo pipefail
show() { echo "=== $1 (exit $2)"; }
git apply tmp96/T286-test-only.diff; echo "--- 새 테스트를 옛 코드에"; (cd apps/bff && bun test src/modules/task/insights.test.ts 2>&1 | tail -4); git checkout -q apps
git apply tmp96/T286.diff || exit 1
bunx biome check apps packages; show biome $?
(cd apps/bff && bunx tsc --noEmit); show typecheck $?
bun run lint:deps > /tmp/deps.log 2>&1; show deps $?
cp tmp96/old-insights.txt apps/bff/src/modules/task/old-insights.ts; cp tmp96/T286-compare.txt apps/bff/src/modules/task/compare.test.ts
(cd apps/bff && bun test src/modules/task/compare.test.ts 2>&1 | tail -30 | cut -c1-1500); rm apps/bff/src/modules/task/old-insights.ts apps/bff/src/modules/task/compare.test.ts
scripts/ci/bff-test-no-skip.sh > /tmp/bff.log 2>&1; c=$?; grep -E '^\(fail\)|^bff:' /tmp/bff.log; show bff $c
PYTHONPATH=tmp96 python3 tmp96/T286-mutations.py
