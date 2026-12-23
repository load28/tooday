#!/usr/bin/env bash
set -uo pipefail
redis() { docker exec $(docker ps -q --filter publish=6379) redis-cli "$@"; }
start() {
  (cd apps/bff && NODE_ENV=development DATABASE_URL=$PG_TEST_URL REDIS_URL=$REDIS_TEST_URL BFF_ALLOWED_ORIGINS=http://$1:3000 BFF_RATE_LIMIT_SIGNUP_IP=1000 BFF_RATE_LIMIT_LOGIN_IP=1000 BFF_RATE_LIMIT_REFRESH_IP=1000 exec bun src/index.ts > /tmp/bff.log 2>&1) & bffpid=$!
  (cd apps/web && PORT=3000 BFF_PUBLIC_URL=http://$2:3002 BFF_INTERNAL_URL=http://localhost:3002 exec node .output/server/index.mjs > /tmp/web.log 2>&1) & webpid=$!
  for i in $(seq 60); do curl -sf localhost:3002/ready >/dev/null && curl -s -o /dev/null localhost:3000/login && break; sleep 0.5; done
}
stop() { kill $bffpid $webpid; wait $bffpid $webpid 2>/dev/null; }
measure() {
  (cd apps/web && bun run build > /tmp/build.log 2>&1) || { tail -40 /tmp/build.log; exit 1; }
  for hosts in "$1"; do set -- $hosts
    echo "=== web=$1 api=$2"; redis flushall > /dev/null; start $1 $2
    timeout 400 bun tmp98/${SCRIPT:-scenarios}.ts http://$1:3000 http://$2:3002 || echo FAILED
    if [ $1 = localhost ]; then echo '--- BFF를 끔'; kill $bffpid; wait $bffpid 2>/dev/null; for p in / /projects /login /nope; do echo "$p $(curl -s -o /dev/null -w '%{http_code}' localhost:3000$p)"; done; fi
    echo '--- 웹 로그'; grep -v Listening /tmp/web.log | cut -c1-200 | head -12; stop 2>/dev/null
  done
}
case $1 in
main-only) for i in 1; do bun test ./scripts/signed-in-screens.test.ts; done ;;
old) SCRIPT=flash; git fetch -q --depth 1 origin main && git checkout -q FETCH_HEAD -- apps/web/src || exit 1; grep -c isUserKnown apps/web/src/routes/_app/route.tsx; measure "$2" ;;
design) git apply tmp98/product.diff; measure ;;
fixed) SCRIPT=flash; measure "$2" ;;
suite) git apply tmp98/product.diff; python3 tmp98/fix.py
  bunx biome check apps packages scripts 2>&1 | tail -40; bun run typecheck 2>&1 | grep -E "error|Tasks:"; bun run lint:deps 2>&1 | tail -4; (cd apps/web; bunx vitest run 2>&1 | grep -E "FAIL|Tests|Error" | head -30)
  for i in 1 2 3; do redis flushall >/dev/null; bun test ./scripts/signed-in-screens.test.ts; done
  echo '=== Chrome이 없을 때'; redis flushall >/dev/null; sed -i "s/'google-chrome',/'google-chrome-missing',/" scripts/chrome.ts; bun test ./scripts/signed-in-screens.test.ts; git checkout scripts/chrome.ts
  echo '=== BFF가 켜지지 못할 때'; REDIS_TEST_URL=redis://localhost:1 bun test ./scripts/signed-in-screens.test.ts 2>&1 | tail -60
  echo '=== 남은 프로세스와 포트'; pgrep -af 'chrome|index.mjs|src/index.ts' | cut -c1-120; ss -ltnp | grep -E ':(3000|3002) '; ls /tmp | grep chrome- ;;
esac
exit 0
