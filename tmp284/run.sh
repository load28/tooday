#!/usr/bin/env bash
set -uo pipefail
S=apps/bff/src/platform/db/sync.ts; P=apps/bff/src/platform/db/postgres.ts
if [ "$1" = check ]; then
echo "=== check"
(cd apps/bff && bunx tsc --noEmit); echo "typecheck exit $?"
bunx biome check --diagnostic-level=error .; echo "biome exit $?"
bun run lint:deps 2>&1 | tail -4; echo "deps exit ${PIPESTATUS[0]}"
scripts/ci/bff-test-no-skip.sh > /tmp/bff.log 2>&1; c=$?; grep -E '^\(fail\)|^bff:|^error:' /tmp/bff.log; echo "bff exit $c"
grep -A12 'user-write-turns.test' /tmp/bff.log | head -16
fi
if [ "$1" = measure ]; then
measure() {
  echo "=== measure $1"
  for f in process store monopoly; do cp "tmp284/$f.txt" "apps/bff/src/tmp-$f.test.ts"; (cd apps/bff && VARIANT="$1" bun test "src/tmp-$f.test.ts" 2>&1 | grep -E 'RESULT|\(fail\)|error:' | sed "s/^RESULT write/RESULT $1 write/;s/^RESULT lock/RESULT $1 lock/"); rm "apps/bff/src/tmp-$f.test.ts"; done
}
measure new
cp tmp284/stress.txt apps/bff/src/tmp-stress.test.ts; (cd apps/bff && bun test src/tmp-stress.test.ts 2>&1 | grep -E 'RESULT|\(fail\)|error:'); rm apps/bff/src/tmp-stress.test.ts
sed -i 's/return db.userWriteTurns.run(userId, () =>$/return ((_u: string, w: () => Promise<T>) => w())(userId, () =>/' $S; git diff --stat -- $S
measure old; git checkout -q -- $S
sed -i 's/maxWaitMs: options.timeouts.statementTimeoutMs/maxWaitMs: 10_000/' $P; git diff --stat -- $P
echo "=== fixed10"; cp tmp284/store.txt apps/bff/src/tmp-store.test.ts; (cd apps/bff && VARIANT=fixed10 bun test src/tmp-store.test.ts 2>&1 | grep -E 'RESULT|\(fail\)'); rm apps/bff/src/tmp-store.test.ts; git checkout -q -- $P
fi
if [ "$1" = mutations ]; then
echo "=== mutations"; python3 tmp284/mutations.py
fi
