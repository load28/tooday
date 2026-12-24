#!/usr/bin/env bash
set -uo pipefail
A=apps/bff/src/modules/auth/adapters
case $1 in
bff) scripts/ci/bff-test-no-skip.sh > /tmp/o 2>&1; echo "## bff $?"; grep -E '^\(fail\)|^bff:' /tmp/o | sed 's/^/## /' ;;
checks) bun run typecheck > /tmp/o 2>&1; echo "## typecheck $?"; grep -E 'error' /tmp/o | head -20; bunx --no-install biome check --diagnostic-level=error apps packages docs scripts > /tmp/o 2>&1; echo "## biome $?"; tail -30 /tmp/o; bun run lint:deps > /tmp/o 2>&1; echo "## deps $?" ;;
mut) python3 tmp319/mut.py $2 $3 ;;
one) git show 018ce05:$A/sql.ts > $A/sql-main.ts; cp tmp319/$2.test.ts apps/bff/src/tmp319.test.ts; (cd apps/bff && NO_COLOR=1 L=new bun test src/tmp319.test.ts 2>&1 | grep -E '^##|error|\(fail\)') ;;
esac
exit 0
