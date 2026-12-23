#!/usr/bin/env bash
set -uo pipefail
show() { echo "=== $1 (exit $2)"; }
git apply tmp96/T285.diff || exit 1
bunx biome check apps packages; show biome $?
(cd apps/web && bunx tsc --noEmit); show typecheck $?
bun run lint:deps > /tmp/deps.log 2>&1; c=$?; tail -5 /tmp/deps.log; show deps $c
(cd apps/web && bunx vitest run) > /tmp/web.log 2>&1; c=$?; grep -vE '✓' /tmp/web.log | tail -90; show web $c
echo "--- 새 테스트를 옛 코드에"; git stash -q -- apps/web/src/entities/task/summaries.ts apps/web/src/entities/task/insights.ts; (cd apps/web && bunx vitest run src/entities/task/aggregate-retry.test.ts 2>&1 | grep -E '✓|✗|×|Tests'); git stash pop -q
PYTHONPATH=tmp96 python3 tmp96/T285-mutations.py
