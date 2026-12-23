#!/usr/bin/env bash
set -uo pipefail
flush() { docker exec $(docker ps -q --filter publish=6379) redis-cli flushall >/dev/null; }
case $1 in
check) (bunx biome check apps packages scripts 2>&1 | grep -vE "^ *$" | tail -30) ; bun run typecheck 2>&1 | grep -E "error|Tasks:"; bun run lint:deps 2>&1 | tail -6; (cd apps/web; bunx vitest run 2>&1 | grep -E "FAIL|Tests|Error:" | head -40); python3 tmp98/mut.py unit ;;
oldunit) git stash -q 2>/dev/null; git checkout origin/main -- apps/web/src/router.tsx; (cd apps/web; bunx vitest run src/app/session-lost.test.ts 2>&1 | grep -vE "^ +at" | tail -60) ;;
mut) python3 tmp98/mut.py chrome $2 ;;
repeat) for i in 1 2 3 4 5; do flush; bun test ./scripts/signed-in-screens.test.ts 2>&1 | grep -E "^\(|^ *[0-9]+ (pass|fail)|error|Ran"; done
  echo '=== 3002 포트를 다른 서버가 씀'; python3 -m http.server 3002 >/dev/null 2>&1 & p=$!; sleep 1; flush; timeout 100 bun test ./scripts/signed-in-screens.test.ts 2>&1 | grep -vE "^ +at|^\[33m" | cut -c1-300 | tail -40; kill $p
  echo '=== 남은 것'; pgrep -af 'chrome|index.mjs|src/index.ts' | cut -c1-120; ss -ltnp | grep -E ':(3000|3002) ' ;;
esac
exit 0
