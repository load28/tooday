#!/usr/bin/env bash
set -uo pipefail
(cd apps/web && bun run build > /tmp/build.log 2>&1) || { tail -40 /tmp/build.log; exit 1; }
REDIS=$(docker ps --format '{{.ID}} {{.Image}}' | grep redis | cut -d' ' -f1)
export REDIS_CONTAINER=$REDIS
start() { # 웹 호스트, API 호스트, 액세스 수명
  (cd apps/bff && NODE_ENV=development BFF_LOG_FORMAT=json DATABASE_URL=$PG_TEST_URL REDIS_URL=$REDIS_TEST_URL BFF_ALLOWED_ORIGINS=http://$1:3000 BFF_ACCESS_TTL_MS=$3 exec bun src/index.ts > /tmp/bff.log 2>&1) & BFF=$!
  (cd apps/web && PORT=3000 BFF_PUBLIC_URL=http://$2:3002 BFF_INTERNAL_URL=http://localhost:3002 exec node .output/server/index.mjs > /tmp/web.log 2>&1) & WEB=$!
  for i in $(seq 60); do curl -sf localhost:3002/ready >/dev/null && curl -s -o /dev/null localhost:3000/login && break; sleep 0.5; done
}
stop() { pkill -f src/index.ts; pkill -f .output/server/index.mjs; sleep 1; }
round() {
  echo "=== $4 web=$1 api=$2 accessTtl=$3ms"; start $1 $2 $3
  timeout 150 node tmp98/browser.mjs http://$1:3000 http://$2:3002 $4 || { echo FAILED; tail -5 /tmp/bff.log; tail -5 /tmp/web.log; }
  [ $4 = outage ] && { grep -E 'request' /tmp/bff.log | grep -vE '"status":200' | cut -c1-240 | head -40; grep -c . /tmp/web.log; head -c 1500 /tmp/web.log; }
  stop
}
round localhost localhost 900000 open
round localhost localhost 4000 expired
round app.tooday.test api.tooday.test 900000 open
round localhost localhost 900000 outage
round localhost localhost 4000 outage-expired
exit 0
