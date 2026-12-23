#!/usr/bin/env bash
set -uo pipefail
BASE=5c2154b
FILES="src/app.test.ts src/app.security.test.ts src/auth-abuse.test.ts src/auth-cookie-prefix.test.ts src/multi-instance.test.ts src/password-policy.test.ts src/resource-protection.test.ts src/change-password.test.ts"
show() { echo "=== $1 (exit $2)"; }
names() {
  (cd apps/bff && bun test $FILES --reporter=junit --reporter-outfile=/tmp/$1.xml > /tmp/$1.log 2>&1)
  grep -E '^ *[0-9]+ (pass|fail|skip|todo)$|^\(fail\)' /tmp/$1.log
  grep -oE '<testcase name="[^"]*" classname="[^"]*"' /tmp/$1.xml | sort > /tmp/$1.names; wc -l /tmp/$1.names
}
bunx biome check apps packages docs; show biome $?
bun run typecheck > /tmp/type.log 2>&1; c=$?; tail -5 /tmp/type.log; show typecheck $c
bun run lint:deps > /tmp/deps.log 2>&1; c=$?; tail -5 /tmp/deps.log; show deps $c
names new
for f in $FILES; do git show $BASE:apps/bff/$f > apps/bff/$f; done
names old
git checkout -q HEAD -- apps/bff/src
diff /tmp/old.names /tmp/new.names; show names $?
echo "로그 줄 수 old $(wc -l < /tmp/old.log) new $(wc -l < /tmp/new.log)"
PYTHONPATH=tmp287 python3 tmp287/mutations.py
git status --short
