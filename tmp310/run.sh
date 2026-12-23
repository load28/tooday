#!/usr/bin/env bash
set -uo pipefail
root=$PWD
flush() { docker exec $(docker ps -q --filter publish=6379) redis-cli flushall > /dev/null; }
bff() { local dir=$1 log=$2; shift 2
  (cd $dir/apps/bff && env NODE_ENV=development BFF_LOG_FORMAT=json DATABASE_URL=$PG_TEST_URL REDIS_URL=$REDIS_TEST_URL BFF_ALLOWED_ORIGINS=http://localhost:3000 BFF_RATE_LIMIT_SIGNUP_IP=100000 "$@" bun src/index.ts > $log 2>&1) &
  for i in $(seq 60); do curl -sf localhost:3002/ready > /dev/null && break; sleep 0.5; done; }
stop() { pkill -f src/index.ts; pkill -f server/index.mjs; sleep 1; }
git fetch -q --depth=1 origin a22bf1507e69047b6f812096dfbe50cb63305afb && git worktree add -q /tmp/old FETCH_HEAD && (cd /tmp/old && bun install --frozen-lockfile > /dev/null 2>&1)
case $1 in
recheck-blip) git apply tmp310/recheck.diff || exit 1; cp tmp310/blip.test.ts apps/web/src/blip.test.ts; flush; bff $root /tmp/b.log BFF_RATE_LIMIT_TRPC_ANON=100000
  (cd apps/web && BFF_INTERNAL_URL=http://localhost:3002 LABEL='한 번 더 확인' bunx vitest run src/blip.test.ts 2>&1 | grep -E 'FAIL|Error:|Tests'); cat /tmp/blip.txt ;;
recheck-chrome) git apply tmp310/recheck.diff && git apply tmp310/309-on-pr.diff || exit 1
  (cd apps/web && bun run build > /tmp/build.log 2>&1) || { tail -40 /tmp/build.log; exit 1; }
  for hosts in 'localhost localhost' 'app.tooday.test api.tooday.test'; do set -- $hosts; flush; bff $root /tmp/bff-c.log BFF_ALLOWED_ORIGINS=http://$1:3000
    (cd apps/web/.output && PORT=3000 BFF_PUBLIC_URL=http://$2:3002 BFF_INTERNAL_URL=http://localhost:3002 exec node server/index.mjs > /tmp/web.log 2>&1) & sleep 3
    timeout 300 bun tmp310/screens.ts http://$1:3000 http://$2:3002 "한 번 더 확인 $1" || echo FAILED; docker unpause $(docker ps -aq --filter publish=6379) 2> /dev/null; stop; done ;;
blip)
  for v in old new; do d=$root; [ $v = old ] && d=/tmp/old
    cp tmp310/blip.test.ts $d/apps/web/src/blip.test.ts
    flush; bff $d /tmp/bff-$v.log BFF_RATE_LIMIT_TRPC_ANON=100000
    (cd $d/apps/web && BFF_INTERNAL_URL=http://localhost:3002 LABEL="$v" bunx vitest run src/blip.test.ts 2>&1 | grep -E "FAIL|Error:|Tests"); stop
    flush; bff $d /tmp/bff-d-$v.log
    (cd $d/apps/web && PEOPLE=150 BFF_INTERNAL_URL=http://localhost:3002 LABEL="$v 기본 한도" bunx vitest run src/blip.test.ts -t '한 IP에서' 2>&1 | grep -E "FAIL|Error:|Tests"); stop
    rm $d/apps/web/src/blip.test.ts
  done; cat /tmp/blip.txt
  echo '--- 새 BFF의 까닭 로그'; grep session_check_failed /tmp/bff-new.log | cut -c1-600 | head -8 ;;
chrome)
  (cd /tmp/old && git apply $root/tmp310/309-on-main.diff) || exit 1; git apply tmp310/309-on-pr.diff || exit 1
  for d in /tmp/old $root; do (cd $d/apps/web && bun run build > /tmp/build.log 2>&1) || { tail -40 /tmp/build.log; exit 1; }; done
  for hosts in "localhost localhost" "app.tooday.test api.tooday.test"; do for v in old new; do
    d=$root; [ $v = old ] && d=/tmp/old; set -- $hosts; flush
    bff $d /tmp/bff-c.log BFF_ALLOWED_ORIGINS=http://$1:3000
    (cd $d/apps/web/.output && PORT=3000 BFF_PUBLIC_URL=http://$2:3002 BFF_INTERNAL_URL=http://localhost:3002 exec node server/index.mjs > /tmp/web.log 2>&1) & sleep 3
    timeout 300 bun tmp310/screens.ts http://$1:3000 http://$2:3002 "$v $1" || echo FAILED
    docker unpause $(docker ps -aq --filter publish=6379) 2> /dev/null; stop
  done; done ;;
mut) cp tmp310/outage.test.ts apps/bff/src/tmp-outage.test.ts; (cd apps/bff && bun test src/tmp-outage.test.ts 2>&1 | tail -40); rm apps/bff/src/tmp-outage.test.ts; python3 tmp310/mut.py ;;
devmut) python3 tmp310/devmut.py ;;
esac
exit 0
