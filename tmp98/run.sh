#!/usr/bin/env bash
set -uo pipefail
build() { (cd apps/web && bun run build > /tmp/build.log 2>&1) || { tail -40 /tmp/build.log; exit 1; }; rm -rf /tmp/web-$1; cp -r apps/web/.output /tmp/web-$1; }
start() { # 빌드, 웹 호스트, API 호스트, 액세스 수명
  (cd apps/bff && NODE_ENV=development BFF_LOG_FORMAT=json DATABASE_URL=$PG_TEST_URL REDIS_URL=$REDIS_TEST_URL BFF_ALLOWED_ORIGINS=http://$2:3000 BFF_ACCESS_TTL_MS=$4 exec bun src/index.ts > /tmp/bff.log 2>&1) &
  (cd /tmp/web-$1 && PORT=3000 BFF_PUBLIC_URL=http://$3:3002 BFF_INTERNAL_URL=http://localhost:3002 exec node server/index.mjs > /tmp/web.log 2>&1) &
  for i in $(seq 60); do curl -sf localhost:3002/ready >/dev/null && curl -s -o /dev/null localhost:3000/login && break; sleep 0.5; done
}
stop() { pkill -f src/index.ts; pkill -f /server/index.mjs; pkill -f server/index.mjs; sleep 1; }
round() { echo "=== $1 web=$2 api=$3"; start $1 $2 $3 900000; timeout 120 bun tmp98/switch.ts http://$2:3000 http://$3:3002 || echo FAILED; stop; }
case $1 in
main) build main; round main localhost localhost ;;
pr309) git fetch -q origin pull/309/head && git checkout -q FETCH_HEAD -- apps packages || exit 1; build pr; round pr localhost localhost; round pr app.tooday.test api.tooday.test ;;
esac
exit 0
