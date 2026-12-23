#!/usr/bin/env bash
set -uo pipefail
OLD=50aeeb3
show() { echo "=== $1 (exit $2)"; }
echo "--- 되풀이"
f=0; for i in $(seq 30); do (cd apps/bff && bun test src/platform/db/job-lock.test.ts src/platform/periodic-job.test.ts src/platform/db/audit-retention.test.ts > /tmp/r.log 2>&1) || { f=$((f+1)); grep '(fail)' /tmp/r.log; }; done; echo "RESULT repeat 30 fail=$f"
f=0; for i in $(seq 20); do (cd apps/bff && bun test src/index.test.ts -t "주기 작업" > /tmp/r.log 2>&1) || { f=$((f+1)); grep '(fail)' /tmp/r.log; }; done; echo "RESULT repeat index 20 fail=$f"
exit 0
