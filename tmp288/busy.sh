#!/usr/bin/env bash
set -uo pipefail
OLD=50aeeb3
show() { echo "=== $1 (exit $2)"; }
for i in $(seq 16); do (while :; do :; done) & done
f=0; for i in $(seq 15); do (cd apps/bff && bun test src/platform/db/job-lock.test.ts src/platform/periodic-job.test.ts > /tmp/r.log 2>&1) || { f=$((f+1)); grep '(fail)' /tmp/r.log; }; done; echo "RESULT repeat busy 15 fail=$f"
f=0; for i in $(seq 10); do (cd apps/bff && bun test src/index.test.ts -t "주기 작업" > /tmp/r.log 2>&1) || { f=$((f+1)); grep '(fail)' /tmp/r.log; }; done; echo "RESULT repeat busy index 10 fail=$f"
kill $(jobs -p)
exit 0
