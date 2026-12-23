#!/usr/bin/env bash
set -uo pipefail
task="$1"
show() { echo "=== $1 (exit $2)"; }
if [ "$task" = T283 ]; then
  sed -i 's/export interface HttpConfig {/export interface HttpConfig {\n  addedField: number;/' apps/bff/src/platform/config/http.ts
  (cd apps/bff && bunx tsc --noEmit | grep -c 'error TS'); echo "^ 옛 코드에서 필드 하나를 더했을 때의 타입 오류 수"
  git checkout -q apps/bff
  (cd apps/bff && bun test src/app.test.ts src/app.security.test.ts src/auth-abuse.test.ts src/auth-cookie-prefix.test.ts src/multi-instance.test.ts src/password-policy.test.ts src/resource-protection.test.ts 2>&1 | tail -6); echo "^ 옛 코드의 일곱 파일"
fi
if [ "$task" = T281 ]; then
  cp tmp95/race.txt apps/bff/src/race.test.ts; (cd apps/bff && bun test src/race.test.ts 2>&1 | grep RESULT); echo "^ 옛 코드"
fi
git apply "tmp95/$task.diff" || exit 1
if [ "$task" = T281 ]; then
  (cd apps/bff && bun test src/race.test.ts 2>&1 | grep RESULT); echo "^ 새 코드"; rm apps/bff/src/race.test.ts
fi
(cd apps/bff && bunx tsc --noEmit); show typecheck $?
bunx biome check apps/bff; show biome $?
bun run lint:deps > /tmp/deps.log 2>&1; c=$?; tail -5 /tmp/deps.log; show deps $c
if [ "$task" = T283 ]; then
  (cd apps/bff && bun test src/app.test.ts src/app.security.test.ts src/auth-abuse.test.ts src/auth-cookie-prefix.test.ts src/multi-instance.test.ts src/password-policy.test.ts src/resource-protection.test.ts 2>&1 | tail -6); echo "^ 새 코드의 일곱 파일"
fi
scripts/ci/bff-test-no-skip.sh > /tmp/bff.log 2>&1; c=$?; grep -E '^\(fail\)|^bff:' /tmp/bff.log; show bff $c
(cd tmp95 && true); PYTHONPATH=tmp95 python3 "tmp95/$task-mutations.py"
