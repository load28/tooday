#!/usr/bin/env bash
set -uo pipefail
OLD=50aeeb3
show() { echo "=== $1 (exit $2)"; }
node_modules/.bin/biome check --write apps/bff > /tmp/b.log 2>&1; show biome-write $?; tail -40 /tmp/b.log
echo DIFFSTART; git diff -- apps; echo DIFFEND
node_modules/.bin/biome check apps/bff > /tmp/b.log 2>&1; show biome $?
(cd apps/bff && ../../node_modules/.bin/tsc --noEmit); show typecheck $?
bun run lint:deps > /tmp/deps.log 2>&1; show deps $?; tail -3 /tmp/deps.log
scripts/ci/bff-test-no-skip.sh > /tmp/bff.log 2>&1; c=$?; grep -E '^\(fail\)|^bff:|error:' /tmp/bff.log | head -40; show bff $c

exit 0
