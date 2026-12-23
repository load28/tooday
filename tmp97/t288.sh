#!/usr/bin/env bash
set -uo pipefail
show() { echo "=== $1 (exit $2)"; }
rm -f apps/bff/src/tmp97-*.ts; git checkout -q 50aeeb3 -- apps/bff/src/trpc/init.ts 
cp tmp97/pool-jobs.txt apps/bff/src/pooljobs.test.ts
echo "--- 옛 코드"; (cd apps/bff && bun test src/pooljobs.test.ts 2>&1 | grep -E "RESULT|\(fail\)")
rm apps/bff/src/pooljobs.test.ts
git apply tmp97/T288.diff || exit 1
bunx biome check --write apps/bff > /tmp/b.log 2>&1; show biome-write $?; tail -30 /tmp/b.log
echo DIFFSTART; git add -A apps; git diff --cached 50aeeb3 -- apps | gzip -9 | base64 -w0; echo; echo DIFFEND
(cd apps/bff && bunx tsc --noEmit); show typecheck $?
bun run lint:deps > /tmp/deps.log 2>&1; c=$?; tail -5 /tmp/deps.log; show deps $c
scripts/ci/bff-test-no-skip.sh > /tmp/bff.log 2>&1; c=$?; grep -E '^\(fail\)|^bff:|error:' /tmp/bff.log | head -30; show bff $c
sed -e "s/startRefreshTokenSweep({ store, logger, runJob })/startRefreshTokenSweep({ logger, runJob: lockedJobRunner(db, (conn) => new SqlRefreshTokenStore({ db: conn, idleTtlMs: 1000, absoluteTtlMs: 1000 })) })/; s/startTombstoneSweep({ pruner: new SqlTombstonePruner(db), logger, runJob })/startTombstoneSweep({ logger, runJob: lockedJobRunner(db, (conn) => new SqlTombstonePruner(conn)) })/; s/startAuditRetention({ db, logger, runJob })/startAuditRetention({ logger, runJob: lockedJobRunner(db, (conn) => conn) })/; s/const runJob = .*//; s/const work = (pod: string, db: typeof a) => async () => {/const work = (pod: string, _d: typeof a) => async (db: any) => {/" tmp97/pool-jobs.txt > apps/bff/src/pooljobs.test.ts
echo "--- 새 코드"; (cd apps/bff && bun test src/pooljobs.test.ts 2>&1 | grep -E "RESULT|\(fail\)|error")
rm apps/bff/src/pooljobs.test.ts
PYTHONPATH=tmp97 python3 tmp97/T288-mutations.py
exit 0
