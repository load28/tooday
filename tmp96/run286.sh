#!/usr/bin/env bash
set -uo pipefail
show() { echo "=== $1 (exit $2)"; }
echo "--- 옛 코드"; (cd apps/bff && bun test src/modules/task/insights.test.ts 2>&1 | tail -4)
git apply tmp96/T286.diff || exit 1
bunx biome check apps packages; show biome $?
(cd apps/bff && bunx tsc --noEmit); show typecheck $?
bun run lint:deps > /tmp/deps.log 2>&1; show deps $?
(cd apps/bff && bun test src/modules/task/insights.test.ts 2>&1 | tail -4)
cp tmp96/old-insights.txt apps/bff/src/modules/task/old-insights.ts; cp tmp96/T286-compare.txt apps/bff/src/modules/task/compare.test.ts
(cd apps/bff && bun test src/modules/task/compare.test.ts 2>&1 | tail -30 | cut -c1-1500); rm apps/bff/src/modules/task/old-insights.ts apps/bff/src/modules/task/compare.test.ts
git apply tmp96/T285.diff; (cd apps/web && bunx tsc --noEmit); show T285-typecheck $?; bunx biome check apps/web; show T285-biome $?; (cd apps/web && bunx vitest run src/entities/task 2>&1 | tail -6)
PYTHONPATH=tmp96 python3 tmp96/T286-mutations.py
