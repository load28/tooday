#!/usr/bin/env bash
set -uo pipefail
OLD=50aeeb3
show() { echo "=== $1 (exit $2)"; }
node_modules/.bin/biome check --write apps/bff > /tmp/b.log 2>&1; show biome-write $?; tail -40 /tmp/b.log
echo DIFFSTART; git diff -- apps; echo DIFFEND
node_modules/.bin/biome check apps/bff > /tmp/b.log 2>&1; show biome $?
rm -rf /tmp/new; cp -r apps/bff/src /tmp/new
restore() { rm -rf apps/bff/src; cp -r /tmp/new apps/bff/src; }
(cd apps/bff && ../../node_modules/.bin/tsc --noEmit); show typecheck $?
bun run lint:deps > /tmp/deps.log 2>&1; show deps $?; tail -3 /tmp/deps.log
scripts/ci/bff-test-no-skip.sh > /tmp/bff.log 2>&1; c=$?; grep -E '^\(fail\)|^bff:|error:' /tmp/bff.log | head -40; show bff $c

echo "--- 옛 제품 코드 + 새 테스트"
PRODUCT=$(git diff --name-only $OLD -- apps | grep -v test | grep -v testing.ts)
echo "$PRODUCT"
git checkout -q $OLD -- $PRODUCT
(cd apps/bff && bun test src/platform/db/job-lock.test.ts src/platform/periodic-job.test.ts 2>&1 | grep -E '^\((fail|pass)\)|^ *[0-9]+ (pass|fail)')
(cd apps/bff && bun test src/index.test.ts -t "주기 작업" 2>&1 | grep -E '^\((fail|pass)\)|^ *[0-9]+ (pass|fail)')
restore

measure() { cp "tmp288/$2" apps/bff/src/tmp288.test.ts; echo "--- $1 $2"; (cd apps/bff && LABEL="$1" bun test src/tmp288.test.ts 2>&1 | grep -E "RESULT|\(fail\)|error:"); rm apps/bff/src/tmp288.test.ts; }
measure new session.txt
measure new pool-new.txt
measure new hold.txt
measure new shutdown.txt
rm -rf apps/bff/src; git checkout -q $OLD -- apps/bff/src; 
measure old pool-old.txt
measure old shutdown.txt
git apply tmp288/draft.diff; show draft-apply $?
measure draft shutdown.txt
restore

PYTHONPATH=tmp288 python3 tmp288/mutations.py

echo "--- 되풀이"
f=0; for i in $(seq 30); do (cd apps/bff && bun test src/platform/db/job-lock.test.ts src/platform/periodic-job.test.ts src/platform/db/audit-retention.test.ts > /tmp/r.log 2>&1) || { f=$((f+1)); grep '(fail)' /tmp/r.log; }; done; echo "RESULT repeat 30 fail=$f"
f=0; for i in $(seq 20); do (cd apps/bff && bun test src/index.test.ts -t "주기 작업" > /tmp/r.log 2>&1) || { f=$((f+1)); grep '(fail)' /tmp/r.log; }; done; echo "RESULT repeat index 20 fail=$f"
for i in $(seq 16); do (while :; do :; done) & done
f=0; for i in $(seq 15); do (cd apps/bff && bun test src/platform/db/job-lock.test.ts src/platform/periodic-job.test.ts > /tmp/r.log 2>&1) || { f=$((f+1)); grep '(fail)' /tmp/r.log; }; done; echo "RESULT repeat busy 15 fail=$f"
f=0; for i in $(seq 10); do (cd apps/bff && bun test src/index.test.ts -t "주기 작업" > /tmp/r.log 2>&1) || { f=$((f+1)); grep '(fail)' /tmp/r.log; }; done; echo "RESULT repeat busy index 10 fail=$f"
kill $(jobs -p)
exit 0
