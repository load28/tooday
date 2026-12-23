#!/usr/bin/env bash
set -uo pipefail
build() { (cd apps/web && bun run build > /tmp/build.log 2>&1) || { tail -40 /tmp/build.log; exit 1; }; rm -rf /tmp/web-$1; cp -r apps/web/.output /tmp/web-$1; }
start() { # 빌드, 웹 호스트, API 호스트, 액세스 수명
  (cd apps/bff && NODE_ENV=development BFF_LOG_FORMAT=json DATABASE_URL=$PG_TEST_URL REDIS_URL=$REDIS_TEST_URL BFF_ALLOWED_ORIGINS=http://$2:3000 BFF_ACCESS_TTL_MS=$4 exec bun src/index.ts > /tmp/bff.log 2>&1) &
  (cd /tmp/web-$1 && PORT=3000 BFF_PUBLIC_URL=http://$3:3002 BFF_INTERNAL_URL=http://localhost:3002 exec node server/index.mjs > /tmp/web.log 2>&1) &
  for i in $(seq 60); do curl -sf localhost:3002/ready >/dev/null && curl -s -o /dev/null localhost:3000/login && break; sleep 0.5; done
}
stop() { pkill -f src/index.ts; pkill -f /server/index.mjs; pkill -f server/index.mjs; sleep 1; }
round() { echo "=== $1 web=$2 api=$3 액세스=$4ms"; docker exec $(docker ps -q --filter publish=6379) redis-cli flushall > /dev/null; start $1 $2 $3 $4; timeout 170 bun tmp98/scenarios.ts http://$2:3000 http://$3:3002 $4 || echo FAILED; grep -v Listening /tmp/web.log | head -c 1200; stop; }
if [ "$1" = new ]; then git apply tmp98/T292.diff || exit 1; (cd apps/web; bunx tsc --noEmit | head -20; bunx vitest run 2>&1 | tail -60); bunx biome check apps/web 2>&1 | tail -30; node scripts/lint-deps.mjs 2>&1 | tail -5; fi
build $1
round $1 localhost localhost 900000
round $1 app.tooday.test api.tooday.test 900000
round $1 localhost localhost 4000
round $1 app.tooday.test api.tooday.test 4000
exit 0
