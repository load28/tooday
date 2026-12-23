#!/usr/bin/env bash
set -uo pipefail
flush() { docker exec $(docker ps -q --filter publish=6379) redis-cli flushall >/dev/null; }
chrome() { flush; bun test ./scripts/signed-in-screens.test.ts 2>&1 | grep -vE "^ +at " | grep -E "^\((pass|fail)|^ *[0-9]+ (pass|fail)|rror|Ran" | cut -c1-260; }
case $1 in
check) bunx biome check apps packages scripts 2>&1 | grep -vE "^ *$" | tail -40; bun run typecheck 2>&1 | grep -E "error|Tasks:"; bun run lint:deps 2>&1 | tail -4; bun test scripts 2>&1 | tail -6
  (cd apps/web; bunx vitest run 2>&1 | grep -E "FAIL|Tests|Error:" | head -40); python3 tmp98/mut.py unit ;;
old) git fetch -q --depth 1 origin main
  cp apps/web/src/app/session-lost.test.ts /tmp/; git checkout -q FETCH_HEAD -- apps/web/src; rm -f apps/web/src/routes/-known-user.ts apps/web/src/routes/-session-check.tsx; cp /tmp/session-lost.test.ts apps/web/src/app/
  (cd apps/web; bunx vitest run src/app/session-lost.test.ts 2>&1 | grep -E "✓|×|FAIL|Tests|Error:" | head -40); chrome ;;
mut) python3 tmp98/mut.py chrome $2 ;;
env) for i in 1 2 3; do chrome; done
  echo '=== .env에 다른 쿠키 이름'; echo BFF_ACCESS_COOKIE=tooday_dev > apps/bff/.env; chrome
  echo '=== .env를 읽게 되돌리면'; sed -i "s/'--no-env-file', //" scripts/signed-in-screens.test.ts; chrome; git checkout -q scripts; rm apps/bff/.env
  echo '=== 3000·3002에 살아 있는 개발 서버'
  pg=$(docker ps -q --filter publish=5432); sql() { docker exec $pg psql -U postgres -d tooday_dev -tAc "$1"; }
  docker exec $pg createdb -U postgres tooday_dev
  (cd apps/bff && DATABASE_URL=${PG_TEST_URL%/*}/tooday_dev BFF_PORT=3002 exec bun --no-env-file src/index.ts >/tmp/bff.log 2>&1) & b=$!
  (cd apps/web && PORT=3000 BFF_PUBLIC_URL=http://localhost:3002 exec node .output/server/index.mjs >/tmp/web.log 2>&1) & w=$!
  for i in $(seq 60); do curl -sf localhost:3002/ready >/dev/null && curl -s -o /dev/null localhost:3000/login && break; sleep 0.5; done
  curl -s -o /dev/null -w 'ready %{http_code}\n' localhost:3002/ready
  chrome; echo "개발 DB의 사용자: $(sql 'select count(*) from users')"; tail -3 /tmp/bff.log | cut -c1-200; kill $b $w
  echo '=== 고치기 전 테스트로'; git show 52a4147:scripts/signed-in-screens.test.ts > /dev/null 2>&1 && echo have
  echo '=== 남은 것'; sleep 1; pgrep -af 'chrome|index.mjs|src/index.ts' | cut -c1-120; ls /tmp | grep chrome- ;;
esac
exit 0
