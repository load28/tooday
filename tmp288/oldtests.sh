#!/usr/bin/env bash
set -uo pipefail
OLD=50aeeb3
show() { echo "=== $1 (exit $2)"; }
rm -rf /tmp/new; cp -r apps/bff/src /tmp/new
restore() { rm -rf apps/bff/src; cp -r /tmp/new apps/bff/src; }
echo "--- 옛 제품 코드 + 새 테스트"
PRODUCT=$(git diff --name-only $OLD -- apps | grep -v test | grep -v testing.ts)
echo "$PRODUCT"
git checkout -q $OLD -- $PRODUCT
(cd apps/bff && bun test src/platform/db/job-lock.test.ts src/platform/periodic-job.test.ts 2>&1 | grep -E '^\((fail|pass)\)|^ *[0-9]+ (pass|fail)')
(cd apps/bff && bun test src/index.test.ts -t "주기 작업" 2>&1 | grep -E '^\((fail|pass)\)|^ *[0-9]+ (pass|fail)')
restore

exit 0
