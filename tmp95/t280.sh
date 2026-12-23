#!/usr/bin/env bash
set -uo pipefail
show() { echo "=== $1 (exit $2)"; }
git config user.name load28; git config user.email tjalsdud89@naver.com
git apply tmp95/T280.diff || exit 1
if [ "$1" != checks ]; then PYTHONPATH=tmp95 python3 tmp95/T280-mutations.py "$1"; exit; fi
(cd apps/bff && bunx tsc --noEmit); show typecheck $?
(cd apps/web && bunx tsc --noEmit); show web-typecheck $?
bunx biome check apps packages; show biome $?
bun run lint:deps > /tmp/deps.log 2>&1; c=$?; tail -5 /tmp/deps.log; show deps $c
(cd packages/shared && bunx tsc --noEmit && bun run test) > /tmp/shared.log 2>&1; c=$?; tail -5 /tmp/shared.log; show shared $c
scripts/ci/bff-test-no-skip.sh > /tmp/bff.log 2>&1; c=$?; grep -E '^\(fail\)|^bff:' /tmp/bff.log; show bff $c
(cd apps/web && bunx vitest run) > /tmp/web.log 2>&1; c=$?; tail -40 /tmp/web.log; show web $c
echo "--- 옛 라우터와 옛 화면에 새 테스트"
git show HEAD:apps/bff/src/modules/auth/router.ts > apps/bff/src/modules/auth/router.ts
(cd apps/bff && bun test src/app.test.ts 2>&1 | grep -E '^\(fail\)| pass$| fail$')
git show HEAD:apps/web/src/features/auth/signup-screen.tsx > apps/web/src/features/auth/signup-screen.tsx
(cd apps/web && bunx vitest run src/features/auth/signup-lost-answer.test.tsx 2>&1 | grep -E '✓|×|Tests')
