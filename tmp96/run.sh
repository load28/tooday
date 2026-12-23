#!/usr/bin/env bash
set -uo pipefail
cp tmp96/monopoly.txt apps/bff/src/tmp-monopoly.test.ts
(cd apps/bff && bun test src/tmp-monopoly.test.ts > /tmp/m.log 2>&1); grep RESULT /tmp/m.log; tail -15 /tmp/m.log
