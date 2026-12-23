#!/usr/bin/env bash
set -uo pipefail
build() { (cd apps/web && bun run build > /tmp/build.log 2>&1) || { tail -40 /tmp/build.log; exit 1; }; rm -rf /tmp/web-$1; cp -r apps/web/.output /tmp/web-$1; }
start() { # 빌드, 웹 호스트, API 호스트, 액세스 수명
  (cd apps/bff && NODE_ENV=development BFF_LOG_FORMAT=json DATABASE_URL=$PG_TEST_URL REDIS_URL=$REDIS_TEST_URL BFF_ALLOWED_ORIGINS=http://$2:3000 BFF_ACCESS_TTL_MS=$4 exec bun src/index.ts > /tmp/bff.log 2>&1) &
  (cd /tmp/web-$1 && PORT=3000 BFF_PUBLIC_URL=http://$3:3002 BFF_INTERNAL_URL=http://localhost:3002 exec node server/index.mjs > /tmp/web.log 2>&1) &
  for i in $(seq 60); do curl -sf localhost:3002/ready >/dev/null && curl -s -o /dev/null localhost:3000/login && break; sleep 0.5; done
}
stop() { pkill -f src/index.ts; pkill -f /server/index.mjs; pkill -f server/index.mjs; sleep 1; }
round() { echo "=== $1 web=$2 api=$3 액세스=$4ms"; docker exec $(docker ps -q --filter publish=6379) redis-cli flushall > /dev/null; start $1 $2 $3 $4; timeout 170 bun tmp98/scenarios.ts http://$2:3000 http://$3:3002 $4 ${5:-} || echo FAILED; grep -v Listening /tmp/web.log | head -c 1200; stop; }
case $1 in
old) build old; round old localhost localhost 900000 time; round old app.tooday.test api.tooday.test 900000 time ;;
new) git apply tmp98/T292.diff || exit 1; build new; round new localhost localhost 900000 time; round new app.tooday.test api.tooday.test 900000 ;;
check) git apply tmp98/T292.diff || exit 1
  bun run typecheck 2>&1 | grep -E "error|Tasks:"; (cd apps/web; bunx vitest run 2>&1 | grep -E "FAIL|Tests|❯ src|Error" | head -40); bunx biome check apps packages scripts 2>&1 | tail -30; bun run lint:deps 2>&1 | grep -E "✘|error|no dep"; bun test ./scripts/ci/pr-check-steps.test.ts 2>&1 | tail -5
  for i in 1 2 3; do bun test ./scripts/signed-in-screens.test.ts 2>&1 | grep -vE '^    at ' | tail -45; done
  python3 tmp98/mut292.py ;;
bff293) git apply tmp98/T293.diff || exit 1
  bun run typecheck 2>&1 | grep -E "error|Tasks:"; bunx biome check apps packages scripts 2>&1 | grep -A22 -E "format ━|Found|lint/.*FIXABLE|assist" | head -70
  (cd apps/bff && bun test src/session-store-outage.test.ts 2>&1 | grep -vE "^    at " | tail -30)
  (cd apps/web; bunx vitest run 2>&1 | grep -E "FAIL|Tests |AssertionError" | head -20)
  python3 tmp98/mut293.py ;;
web293) git apply tmp98/T292.diff && git apply tmp98/T293.diff || exit 1; build new; round new localhost localhost 900000 outage; round new app.tooday.test api.tooday.test 900000 outage ;;
main294) python3 tmp98/mut294.py main
  scripts/ci/bff-test-no-skip.sh 2>&1 | grep -E "^\(fail\)|bff: |error:| pass| tests" | tail -8
  sed -i '/^const app = createApp/,/^});/{/^  readiness,$/d}' apps/bff/src/index.ts
  for case in 뺌 그대로; do
    (cd apps/bff && NODE_ENV=development DATABASE_URL=$PG_TEST_URL REDIS_URL=$REDIS_TEST_URL exec bun src/index.ts > /tmp/bff.log 2>&1) &
    for i in $(seq 60); do curl -sf localhost:3002/ready >/dev/null && break; sleep 0.5; done
    pg=$(docker ps -q --filter publish=5432); docker pause $pg > /dev/null
    echo "readiness $case, DB 멈춤: $(curl -s -m 5 -w ' %{http_code}' localhost:3002/ready)"; docker unpause $pg > /dev/null
    pkill -f src/index.ts; sleep 2; git checkout -q -- apps/bff/src/index.ts
  done ;;
new294) git apply tmp98/T294.diff || exit 1
  bun run typecheck 2>&1 | grep -E "error|Tasks:"; bunx biome check apps packages scripts 2>&1 | tail -40; bun run lint:deps 2>&1 | grep -E "✘|error"
  scripts/ci/bff-test-no-skip.sh 2>&1 | grep -E "^\(fail\)|bff: |error:| pass| tests" | tail -30
  python3 tmp98/mut294.py new ;;
main295) python3 tmp98/mut295.py main ;;
new295) git apply tmp98/T295.diff || exit 1
  bun run typecheck 2>&1 | grep -E "error|Tasks:"; bunx biome check apps packages scripts 2>&1 | tail -60; bun run lint:deps 2>&1 | grep -E "✘|error"
  python3 tmp98/mut295.py new ;;
full295) scripts/ci/bff-test-no-skip.sh 2>&1 | grep -E "^\((pass|fail)\)" | sed -E 's/ \[[0-9.]+m?s\]$//' | sort > /tmp/a; git apply tmp98/T295.diff
  scripts/ci/bff-test-no-skip.sh 2>&1 | tee /tmp/l | grep -E "^\((pass|fail)\)" | sed -E 's/ \[[0-9.]+m?s\]$//' | sort > /tmp/b; tail -3 /tmp/l; wc -l /tmp/a /tmp/b; diff /tmp/a /tmp/b && echo 이름과 결과가 같다 ;;
out292) git apply tmp98/T292.diff || exit 1; build new; round new localhost localhost 900000 outage; round new app.tooday.test api.tooday.test 900000 outage ;;
esac
exit 0
