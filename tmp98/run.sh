#!/usr/bin/env bash
set -uo pipefail
root=$PWD; cp -r tmp98 /tmp/t; T=/tmp/t
flush() { docker exec $(docker ps -q --filter publish=6379) redis-cli flushall > /dev/null; }
docker update --restart=no $(docker ps -q) > /dev/null
tree() { git fetch -q --depth=1 origin $1 && git worktree add -q /tmp/tree FETCH_HEAD && cd /tmp/tree && rm -rf tmp293 .github/workflows/tmp293.yml; [ $2 = main ] || git apply $T/retry.diff || exit 1; [ $2 != new3 ] || sed -i 's/withinMs: 4 \* SECOND_MS/withinMs: 3 * SECOND_MS/' apps/bff/src/platform/config/session.ts; bun install --frozen-lockfile > /dev/null 2>&1; }
bff() { local log=$1; shift
  (cd apps/bff && exec env NODE_ENV=development BFF_LOG_FORMAT=json DATABASE_URL=$PG_TEST_URL REDIS_URL=$REDIS_TEST_URL BFF_ALLOWED_ORIGINS=http://localhost:3000 BFF_RATE_LIMIT_SIGNUP_IP=100000 BFF_RATE_LIMIT_TRPC_ANON=100000 BFF_RATE_LIMIT_REFRESH_IP=100000 "$@" bun src/index.ts > $log 2>&1) &
  for i in $(seq 60); do curl -sf localhost:3002/ready > /dev/null && break; sleep 0.5; done; }
stop() { pkill -f src/index.ts; pkill -f server/index.mjs; sleep 1; }
v=${1#*-}; [ $v = main ] && tree 500ce688ae534b4c534afd5ab1f604ef03b6a9ad main || tree 23a492d3349944aae27777d0f66134ae0720d4b8 $v
case $1 in
check-new) bun run typecheck 2>&1 | grep -E "error|Tasks:"; bunx biome check apps packages scripts 2>&1 | tail -60; bun run lint:deps 2>&1 | grep -E "✘|error"
  scripts/ci/bff-test-no-skip.sh 2>&1 | grep -E "^\(fail\)|bff: |error:| pass| tests" | tail -12; python3 $T/mut.py ;;
blip-*) cp $T/blip.test.ts apps/web/src/blip.test.ts; flush; bff /tmp/b.log
  (cd apps/web && BFF_INTERNAL_URL=http://localhost:3002 LABEL=$v bunx vitest run src/blip.test.ts 2>&1 | grep -E 'FAIL|Error:|Tests'); cat /tmp/blip.txt; grep -v '"message":"request"' /tmp/b.log | grep -o '"message":"[a-z_]*"' | sort | uniq -c ;;
load-*) flush; bff /tmp/b.log BFF_RATE_LIMIT_TRPC_USER=100000 BUN_CONFIG_MAX_HTTP_REQUESTS=5000; BUN_CONFIG_MAX_HTTP_REQUESTS=5000 timeout 500 bun $T/load.ts $v $(pgrep -f 'bun src/index.ts' | head -1); grep -o '"message":"[a-z_]*"' /tmp/b.log | sort | uniq -c ;;
chrome-*) (cd apps/web && bun run build > /tmp/build.log 2>&1) || { tail -40 /tmp/build.log; exit 1; }
  for hosts in 'localhost localhost' 'app.tooday.test api.tooday.test'; do set -- $hosts; flush; bff /tmp/bff-c.log BFF_ALLOWED_ORIGINS=http://$1:3000
    (cd apps/web/.output && PORT=3000 BFF_PUBLIC_URL=http://$2:3002 BFF_INTERNAL_URL=http://localhost:3002 exec node server/index.mjs > /tmp/web.log 2>&1) & sleep 3
    timeout 400 bun $T/screens.ts http://$1:3000 http://$2:3002 "$v $1" || echo FAILED; docker unpause $(docker ps -aq --filter publish=6379) 2> /dev/null; stop; done ;;
esac
exit 0
