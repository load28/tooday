#!/usr/bin/env bash
set -uo pipefail
case $1 in
bff) scripts/ci/bff-test-no-skip.sh > /tmp/o 2>&1; echo "## bff $?"; grep -E '^\(fail\)|^bff:|^ *[0-9]+ (pass|fail)' /tmp/o | sed 's/^/## /' ;;
checks) bun run typecheck > /tmp/o 2>&1; echo "## typecheck $?"; grep -E 'error' /tmp/o | head -20; bunx --no-install biome check apps packages docs scripts > /tmp/o 2>&1; echo "## biome $?"; tail -40 /tmp/o; bun run lint:deps > /tmp/o 2>&1; echo "## deps $?" ;;
mut) python3 tmp319/mut.py $2 $3 ;;
one) cp tmp319/$2.test.ts apps/bff/src/tmp319.test.ts; (cd apps/bff && NO_COLOR=1 L=new bun test src/tmp319.test.ts 2>&1 | grep -E '^##|error|\(fail\)')
  if [ "${3:-}" = main ]; then git show 018ce05:apps/bff/src/modules/auth/adapters/redis.ts > apps/bff/src/modules/auth/adapters/redis.ts; for f in sql memory; do git show 018ce05:apps/bff/src/modules/auth/adapters/$f.ts > apps/bff/src/modules/auth/adapters/$f.ts; done; (cd apps/bff && NO_COLOR=1 L=main bun test src/tmp319.test.ts 2>&1 | grep -E '^##|error|\(fail\)'); fi ;;
esac
exit 0
