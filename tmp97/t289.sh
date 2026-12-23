#!/usr/bin/env bash
set -uo pipefail
show() { echo "=== $1 (exit $2)"; }
git apply tmp97/T289.diff || exit 1
bunx biome check --write apps/bff > /tmp/b.log 2>&1; show biome-write $?; tail -30 /tmp/b.log
echo DIFFSTART; git add -A apps; git diff --cached HEAD -- apps | gzip -9 | base64 -w0; echo; echo DIFFEND
(cd apps/bff && bunx tsc --noEmit); show typecheck $?
bun run lint:deps > /tmp/deps.log 2>&1; c=$?; tail -5 /tmp/deps.log; show deps $c
timeout 500 scripts/ci/bff-test-no-skip.sh > /tmp/bff.log 2>&1; c=$?; grep -E '^\(fail\)|^bff:|error:' /tmp/bff.log | head -30; show bff $c
for i in 1 2 3 4 5; do (cd apps/bff && bun test src/user-read-turns.test.ts 2>&1 | grep -E "^ *[0-9]+ (pass|fail)" | tr "\n" " "); done; echo
PYTHONPATH=tmp97 timeout 600 python3 tmp97/T289-mutations.py
exit 0
