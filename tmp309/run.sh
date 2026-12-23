#!/usr/bin/env bash
set -uo pipefail
flush() { docker exec $(docker ps -q --filter publish=6379) redis-cli flushall >/dev/null; }
start() {
  (cd apps/bff && DATABASE_URL=$PG_TEST_URL REDIS_URL=$REDIS_TEST_URL BFF_ALLOWED_ORIGINS=http://$1:3000 BFF_RATE_LIMIT_SIGNUP_IP=1000 exec bun --no-env-file src/index.ts > /tmp/bff.log 2>&1) & bffpid=$!
  (cd apps/web && PORT=3000 BFF_PUBLIC_URL=http://$2:3002 BFF_INTERNAL_URL=http://localhost:3002 exec node .output/server/index.mjs > /tmp/web.log 2>&1) & webpid=$!
  for i in $(seq 60); do curl -sf localhost:3002/ready >/dev/null && curl -s -o /dev/null localhost:3000/login && break; sleep 0.5; done
}
stop() { kill $bffpid $webpid; wait $bffpid $webpid 2>/dev/null; }
build() { (cd apps/web && NODE_ENV=production bun run build > /tmp/build.log 2>&1) || { tail -30 /tmp/build.log; exit 1; }; }
summary() { grep -E "^\(fail|^ *[0-9]+ (pass|fail)|error:|Ran |Expected|Received" | cut -c1-260 | head -30; }
old() { git fetch -q --depth 1 origin main && git checkout -q FETCH_HEAD -- apps/web/src && rm -f apps/web/src/app/session-lost.test.ts; }
case $1 in
unit)
  cp tmp309/lost.test.ts apps/web/src/app/tmp-lost.test.ts
  echo '=== 새 코드'; (cd apps/web; bunx vitest run src/app/tmp-lost.test.ts 2>&1 | grep -vE '^ +at' | tail -50)
  old; cp tmp309/lost.test.ts apps/web/src/app/tmp-lost.test.ts
  echo '=== main'; (cd apps/web; bunx vitest run src/app/tmp-lost.test.ts 2>&1 | grep -vE '^ +at' | tail -50)
  echo '=== main에서 실제 Chrome'; rm apps/web/src/app/tmp-lost.test.ts; build; flush; start localhost localhost; timeout 200 bun tmp309/scenarios.ts http://localhost:3000 http://localhost:3002 settings; stop ;;
chrome)
  build
  echo '=== 설정(새 코드, 같은 호스트)'; flush; start localhost localhost; timeout 200 bun tmp309/scenarios.ts http://localhost:3000 http://localhost:3002 settings; stop
  echo '=== 다른 호스트'; flush; start app.tooday.test api.tooday.test
  for s in settings switch paths; do echo "--- $s"; timeout 300 bun tmp309/scenarios.ts http://app.tooday.test:3000 http://api.tooday.test:3002 $s; done; stop ;;
robust)
  google-chrome --version; T=./scripts/signed-in-screens.test.ts
  for i in 1 2 3 4; do echo "=== 한도를 비우지 않고 $i"; bun test $T 2>&1 | summary; done
  flush; echo '=== CPU를 다 쓰면서'; for i in $(seq $(( $(nproc) * 2 ))); do (while :; do :; done) & done; hogs=$(jobs -p)
  for i in 1 2 3; do flush; /usr/bin/time -f '%es' bun test $T 2>&1 | grep -E "^\(fail|^ *[0-9]+ (pass|fail)|error:|Ran |^[0-9.]+s$"; done; kill $hogs; wait $hogs 2>/dev/null
  flush; echo '=== 개발용 .env가 있을 때'; printf 'BFF_ACCESS_COOKIE=tooday_dev\nBFF_RATE_LIMIT_SIGNUP_IP=1\n' > apps/bff/.env; bun test $T 2>&1 | summary; rm apps/bff/.env
  flush; echo '=== 개발 서버가 3000·3002에 이미 떠 있을 때'; build; docker exec $(docker ps -q --filter publish=5432) psql -qU postgres -c 'create database dev'
  T0=$PG_TEST_URL; PG_TEST_URL=${PG_TEST_URL%/*}/dev; start localhost localhost; export PG_TEST_URL=$T0
  bun test $T 2>&1 | grep -vE '^ +at' | tail -40 | cut -c1-300; echo "개발 DB에 생긴 사용자 $(docker exec $(docker ps -q --filter publish=5432) psql -tU postgres -d dev -c 'select count(*) from users')"; stop; pgrep -af 'chrome|index.mjs|src/index.ts' | cut -c1-100 | head ;;
again)
  for h in "localhost localhost" "app.tooday.test api.tooday.test"; do set -- $h; [ -d apps/web/.output ] || build; flush; start $1 $2; echo "== $h"; for s in settings known-null; do timeout 100 bun tmp309/scenarios.ts http://$1:3000 http://$2:3002 $s; done; stop; done ;;
apart)
  T=./scripts/signed-in-screens.test.ts; build; docker exec $(docker ps -q --filter publish=5432) psql -qU postgres -c 'create database dev'; T0=$PG_TEST_URL; PG_TEST_URL=${PG_TEST_URL%/*}/dev; start localhost localhost; export PG_TEST_URL=$T0
  printf 'BFF_ACCESS_COOKIE=tooday_dev\n' > apps/bff/.env; bun test $T 2>&1 | summary; echo "개발 DB 사용자 $(docker exec $(docker ps -q --filter publish=5432) psql -tU postgres -d dev -c 'select count(*) from users')"; rm apps/bff/.env; stop
  for i in $(seq $(( $(nproc) * 2 ))); do (while :; do :; done) & done; hogs=$(jobs -p); flush; bun test $T 2>&1 | summary; kill $hogs ;;
cells) python3 tmp309/cells.py ;;
root) build; for h in "localhost localhost" "app.tooday.test api.tooday.test"; do set -- $h; flush; start $1 $2; echo "== $h"; timeout 100 bun tmp309/root.ts http://$1:3000 http://$2:3002; stop; done ;;
fix)
  python3 tmp309/fix.py; git diff --stat -- apps; (cd apps/web; bunx tsc --noEmit | head); cp tmp309/lost.test.ts apps/web/src/app/tmp-lost.test.ts
  (cd apps/web; bunx vitest run 2>&1 | grep -E 'FAIL|Tests|RESULT|Error:' | head -30); rm apps/web/src/app/tmp-lost.test.ts
  build; for h in "localhost localhost" "app.tooday.test api.tooday.test"; do set -- $h; flush; start $1 $2; timeout 200 bun tmp309/scenarios.ts http://$1:3000 http://$2:3002 settings; stop; done
  flush; bun test ./scripts/signed-in-screens.test.ts 2>&1 | summary ;;
devmut) python3 tmp309/devmut.py unit; python3 tmp309/devmut.py chrome ;;
headers)
  build; flush; start localhost localhost; echo '=== 새 코드'; bun tmp309/headers.ts > /tmp/new.txt; kill $bffpid; wait $bffpid 2>/dev/null; for p in / /projects /login /nope; do echo "BFF 꺼짐 $p $(curl -s -o /dev/null -w '%{http_code}' localhost:3000$p)" >> /tmp/new.txt; done; echo "ssr_route_failed $(grep -c ssr_route_failed /tmp/web.log)" >> /tmp/new.txt; cat /tmp/new.txt; kill $webpid
  echo '=== 개발용 .env'; printf 'BFF_ACCESS_COOKIE=tooday_dev\n' > apps/bff/.env; sed -i "s/await page.deleteCookie(ACCESS_COOKIE, api);/{ const d = await page.deleteCookie(ACCESS_COOKIE, api); console.log('지우기', JSON.stringify(d)); }/" scripts/signed-in-screens.test.ts
  sed -i "s/deleteCookie: (name: string, address: string) => send(/deleteCookie: async (name: string, address: string) => (console.log('쿠키', ((await send('Network.getCookies', { urls: [address] })) as any).cookies.map((c: any) => c.name).join(',')), send)(/" scripts/chrome.ts
  flush; bun test ./scripts/signed-in-screens.test.ts 2>&1 | grep -E '^쿠키|pass|fail' | sort | uniq -c; rm apps/bff/.env
  git checkout -q scripts; old; echo '=== main에 새 Chrome 테스트만'; flush; bun test ./scripts/signed-in-screens.test.ts 2>&1 | grep -E '^\((pass|fail)|^ *[0-9]+ (pass|fail)' | cut -c1-200
  build; flush; start localhost localhost; bun tmp309/headers.ts > /tmp/old.txt; kill $bffpid; wait $bffpid 2>/dev/null; for p in / /projects /login /nope; do echo "BFF 꺼짐 $p $(curl -s -o /dev/null -w '%{http_code}' localhost:3000$p)" >> /tmp/old.txt; done; echo "ssr_route_failed $(grep -c ssr_route_failed /tmp/web.log)" >> /tmp/old.txt; kill $webpid
  echo '=== main과 다른 줄'; diff /tmp/old.txt /tmp/new.txt ;;
mut) python3 tmp309/mut.py ;;
esac
exit 0
