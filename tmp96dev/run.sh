#!/usr/bin/env bash
set -uo pipefail
show() { echo "=== $1 (exit $2)"; }
T=apps/bff/src/modules/task
bunx biome check apps packages; show biome $?
(cd apps/bff && bunx tsc --noEmit); show typecheck $?
bun run lint:deps > /tmp/deps.log 2>&1; c=$?; tail -5 /tmp/deps.log; show deps $c
scripts/ci/bff-test-no-skip.sh > /tmp/bff.log 2>&1; c=$?; grep -E '^\(fail\)|^bff:' /tmp/bff.log; show bff $c
python3 tmp96dev/types.py.txt; show types $?
cp $T/insights.ts /tmp/new.ts; git show 5c2154b:$T/insights.ts > $T/insights.ts
(cd apps/bff && bun test src/modules/task/insights.test.ts 2>&1 | tail -5); show old-code $?; cp /tmp/new.ts $T/insights.ts
python3 tmp96dev/mut.py.txt src/modules/task/insights.test.ts; show mutations $?
git show 5c2154b:$T/insights.ts > $T/old-insights.ts; sed 's/const MAX_INSIGHTS = 5/const MAX_INSIGHTS = 99/' $T/old-insights.ts > $T/old-uncut.ts; cp tmp96dev/compare.ts.txt $T/compare.ts
(cd apps/bff && N=600000 bun src/modules/task/compare.ts); show compare $?
