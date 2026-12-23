#!/usr/bin/env bash
set -uo pipefail
show() { echo "=== $1 (exit $2)"; }
git fetch -q origin main
base="$(git merge-base HEAD origin/main)"
if [ "$1" = mutations ]; then PYTHONPATH=tmp280 python3 tmp280/mutations.py; exit; fi
if [ "$1" = live ]; then
  git worktree add -q /tmp/old "$base" && (cd /tmp/old && bun install --frozen-lockfile > /dev/null 2>&1)
  psql "$PG_TEST_URL" -qc 'create database live' ; export LIVE_DB="${PG_TEST_URL%/*}/live"
  echo "--- 옛 마이그레이션 뒤 새 마이그레이션"
  (cd /tmp/old/apps/bff && DATABASE_URL="$LIVE_DB" bun src/migrate.ts 2>&1 | tail -2)
  (cd apps/bff && DATABASE_URL="$LIVE_DB" bun src/migrate.ts 2>&1 | tail -2)
  echo "--- 섞인 배포"; bun tmp280/live.ts mixed /tmp/old
  echo "--- Redis를 끊음: 새 코드"; bun tmp280/live.ts outage
  echo "--- Redis를 끊음: 옛 코드"; bun tmp280/live.ts outage /tmp/old
  tail -5 /tmp/bff-*.err
  exit
fi
(cd apps/bff && bunx tsc --noEmit); show typecheck $?
(cd apps/web && bunx tsc --noEmit); show web-typecheck $?
bunx biome check apps packages; show biome $?
bun run lint:deps > /tmp/deps.log 2>&1; c=$?; tail -5 /tmp/deps.log; show deps $c
(cd packages/shared && bunx tsc --noEmit && bun run test) > /tmp/shared.log 2>&1; c=$?; tail -5 /tmp/shared.log; show shared $c
scripts/ci/bff-test-no-skip.sh > /tmp/bff.log 2>&1; c=$?; grep -E '^\(fail\)|^bff:' /tmp/bff.log; [ $c = 0 ] || grep -B25 '^(fail)' /tmp/bff.log | head -120; show bff $c
(cd apps/web && bunx vitest run) > /tmp/web.log 2>&1; c=$?; tail -40 /tmp/web.log; show web $c
echo "--- 옛 라우터와 옛 화면에 새 테스트"
git show "$base":apps/bff/src/modules/auth/router.ts > apps/bff/src/modules/auth/router.ts
(cd apps/bff && bun test src/app.test.ts src/auth-abuse.test.ts 2>&1 | grep -E '^\(fail\)| pass$| fail$')
git show "$base":apps/web/src/features/auth/signup-screen.tsx > apps/web/src/features/auth/signup-screen.tsx
(cd apps/web && bunx vitest run src/features/auth/signup-lost-answer.test.tsx 2>&1 | grep -E '✓|×|Tests')
