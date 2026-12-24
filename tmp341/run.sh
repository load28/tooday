#!/usr/bin/env bash
set -uo pipefail
case $1 in
chk) sed -i "s/ | 'listOverdue';/;/" apps/bff/src/account-deletion-order.test.ts; (cd apps/bff && bunx --no-install tsc --noEmit 2>&1 | grep -E 'error|Property' | sed 's/^/## 빠뜨린 쓰기: /' | head -5); git checkout -q apps; bun run typecheck 2>&1 | grep -E "error|Tasks:"; bunx --no-install biome check . 2>&1 | tail -60; bun run lint:deps 2>&1 | tail -8 ;;
bff) scripts/ci/bff-test-no-skip.sh 2>&1 | grep -E '^\(fail\)|error:|^ *[0-9]+ (pass|fail)|Expected|Received|^bff' | head -80 ;;
mut) python3 tmp341/mut.py "$2" ;;
loop) for i in 1 2 3 4 5 6 7 8; do (while :; do :; done) & done
  f=0; for i in $(seq 1 25); do (cd apps/bff && timeout 100 bun test src/account-deletion-order.test.ts src/modules/auth/adapters/sql.test.ts > /tmp/o 2>&1) || { f=$((f+1)); grep -E '\(fail\)' /tmp/o; }; done; echo "## 25번 가운데 실패 $f"; kill $(jobs -p) ;;
esac
exit 0
