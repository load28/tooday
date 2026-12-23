#!/usr/bin/env bash
set -uo pipefail
OLD=50aeeb3
show() { echo "=== $1 (exit $2)"; }
measure() { cp "tmp288/$2" apps/bff/src/tmp288.test.ts; echo "--- $1 $2"; (cd apps/bff && LABEL="$1" bun test src/tmp288.test.ts 2>&1 | grep -E "RESULT|\(fail\)|error:"); rm apps/bff/src/tmp288.test.ts; }
measure new session.txt
measure new pool-new.txt
rm -rf apps/bff/src; git checkout -q $OLD -- apps/bff/src
measure old pool-old.txt
exit 0
