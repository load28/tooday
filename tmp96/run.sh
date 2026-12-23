#!/usr/bin/env bash
set -uo pipefail
cp tmp96/monopoly2.txt apps/bff/src/tmp-monopoly.test.ts
(cd apps/bff && bun test src/tmp-monopoly.test.ts > /tmp/m.log 2>&1); grep RESULT /tmp/m.log; echo "=== old done"
git apply tmp96/T284.diff || exit 1
(cd apps/bff && bun test src/tmp-monopoly.test.ts > /tmp/m.log 2>&1); grep RESULT /tmp/m.log; echo "=== new done"; tail -5 /tmp/m.log
