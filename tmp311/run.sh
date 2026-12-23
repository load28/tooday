#!/usr/bin/env bash
set -uo pipefail
main() { git apply -R tmp311/new.diff || exit 1; }
bff() { (cd apps/bff && exec env NODE_ENV=development BFF_LOG_FORMAT=json DATABASE_URL=$PG_TEST_URL REDIS_URL=${APP_REDIS-$REDIS_TEST_URL} BFF_ALLOWED_ORIGINS=http://localhost:3000 BFF_RATE_LIMIT_SIGNUP_IP=100000 BFF_RATE_LIMIT_REFRESH_IP=100000 bun src/index.ts > /tmp/b.log 2>&1) & for i in $(seq 60); do curl -sf localhost:3002/ready > /dev/null && break; sleep 0.5; done; docker update --restart=no $(docker ps -q) > /dev/null; }
[ "${2:-new}" = main ] && main
export LABEL=${2:-new}
case $1 in
checks) bun run typecheck 2>&1 | grep -E "error|Tasks:|Failed"; bunx --no-install biome check --diagnostic-level=error apps/bff/src docs 2>&1 | tail -40; bun run lint:deps 2>&1 | grep -E "✘|✔|error" | tail; (cd apps/bff && NO_COLOR=1 bun test 2>&1 | grep -E "\(fail\)|error:|Expected|Received|^ *[0-9]+ (pass|fail|skip)" | head -60) ;;
mut) python3 tmp311/mut.py ;;
fuzz) cp tmp311/fuzz.test.ts.txt apps/bff/src/tmp311.test.ts; cp tmp311/alert.test.ts.txt apps/bff/src/tmp311b.test.ts; (cd apps/bff && timeout 900 bun test src/tmp311.test.ts src/tmp311b.test.ts 2>&1 | grep -E "##|error|fail|pass" | cut -c1-900) ;;
alert) cp tmp311/alert.test.ts.txt apps/bff/src/tmp311b.test.ts; (cd apps/bff && bun test src/tmp311b.test.ts 2>&1 | grep -E "##|error|fail|pass") ;;
sqlrefresh) export APP_REDIS=; bff; cp tmp311/refresh.ts.txt /tmp/refresh.ts; timeout 500 bun --no-install /tmp/refresh.ts "$LABEL SQL저장소" ;;
refresh) bff; cp tmp311/refresh.ts.txt /tmp/refresh.ts; timeout 500 bun --no-install /tmp/refresh.ts $LABEL ;;
bench) cp -a . /tmp/mainrepo; (cd /tmp/mainrepo && git apply -R tmp311/new.diff && git diff --stat | tail -1); cp tmp311/bench.ts.txt apps/bff/src/tmp311.ts
 for x in "/tmp/mainrepo 3102" "$PWD 3103"; do set -- $x; (cd $1/apps/bff && exec env NODE_ENV=development BFF_LOG_FORMAT=json PORT=$2 BFF_PORT=$2 DATABASE_URL=$PG_TEST_URL REDIS_URL=$REDIS_TEST_URL BFF_RATE_LIMIT_SIGNUP_IP=100000 BFF_RATE_LIMIT_REFRESH_IP=10000000 bun src/index.ts > /tmp/b$2.log 2>&1) & sleep 6; curl -s localhost:$2/ready; done
 (cd apps/bff && timeout 500 bun --no-install src/tmp311.ts 2>&1 | cut -c1-300) ;;
load) bff; cp tmp311/load.ts.txt apps/bff/src/tmp311.ts; (cd apps/bff && BUN_CONFIG_MAX_HTTP_REQUESTS=4000 timeout 500 bun --no-install src/tmp311.ts $LABEL 2>&1 | cut -c1-900); grep -oE '"(message|event|msg)":"[^"]*"' /tmp/b.log | sort | uniq -c | sort -rn | head -8 ;;
create) export TOKEN=$3; bff; cp tmp311/create.test.ts.txt apps/web/src/app/tmp311.test.ts; (cd apps/web && timeout 700 bunx --no-install vitest run src/app/tmp311.test.ts 2>&1 | grep -E "##|Error|FAIL|Tests" | cut -c1-600) ;;
esac
exit 0
