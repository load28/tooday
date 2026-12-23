#!/usr/bin/env bash
set -uo pipefail
show() { echo "=== $1 (exit $2)"; }
FILES="src/app.test.ts src/app.security.test.ts src/auth-abuse.test.ts src/auth-cookie-prefix.test.ts src/multi-instance.test.ts src/password-policy.test.ts src/resource-protection.test.ts src/change-password.test.ts"
names() { (cd apps/bff && bun test $FILES --reporter=junit --reporter-outfile=/tmp/$1.xml > /tmp/$1.log 2>&1); tail -5 /tmp/$1.log; grep -oE '<testcase name="[^"]*" classname="[^"]*"' /tmp/$1.xml | sort > /tmp/$1.names; wc -l /tmp/$1.names; }
names old
git apply tmp96/T287.diff || exit 1
bunx biome check --write apps/bff/src > /tmp/b.log 2>&1; tail -20 /tmp/b.log; git diff --stat; echo DIFFSTART; git add -N apps; git diff -- apps/bff/src > /tmp/fixed.diff; git apply -R /tmp/fixed.diff; git reset -q; git apply tmp96/T287.diff; git add -N apps; git diff -- apps/bff/src | diff - /tmp/fixed.diff; echo DIFFEND
git reset -q; git checkout -q apps; rm -f apps/bff/src/testing.ts; git apply /tmp/fixed.diff
bunx biome check apps packages; show biome $?
(cd apps/bff && bunx tsc --noEmit); show typecheck $?
bun run lint:deps > /tmp/deps.log 2>&1; c=$?; tail -5 /tmp/deps.log; show deps $c
names new; diff /tmp/old.names /tmp/new.names && echo "같은 테스트 이름"
scripts/ci/bff-test-no-skip.sh > /tmp/bff.log 2>&1; c=$?; grep -E '^\(fail\)|^bff:' /tmp/bff.log; show bff $c
PYTHONPATH=tmp96 python3 tmp96/T287-mutations.py
