#!/usr/bin/env bash
set -uo pipefail
root=$PWD
flush() { docker exec $(docker ps -q --filter publish=6379) redis-cli flushall > /dev/null; }
bff() { # 폴더, 로그, 나머지는 환경 변수
  local dir=$1 log=$2; shift 2
  (cd $dir/apps/bff && env NODE_ENV=development BFF_LOG_FORMAT=json DATABASE_URL=$PG_TEST_URL REDIS_URL=$REDIS_TEST_URL BFF_ALLOWED_ORIGINS=http://localhost:3000 BFF_RATE_LIMIT_SIGNUP_IP=100000 BFF_RATE_LIMIT_TRPC_ANON=100000 "$@" bun src/index.ts > $log 2>&1) &
  for i in $(seq 60); do curl -sf localhost:3002/ready > /dev/null && break; sleep 0.5; done
}
stop() { pkill -f src/index.ts; pkill -f server/index.mjs; sleep 1; }
old() { git fetch -q --depth=1 origin main && git worktree add -q /tmp/old FETCH_HEAD && (cd /tmp/old && bun install --frozen-lockfile > /dev/null 2>&1); }
case $1 in
check)
  bun run typecheck 2>&1 | grep -E "error|Tasks:"
  bunx biome check --write apps scripts packages 2>&1 | tail -30; git diff -- apps scripts packages
  bun run lint:deps 2>&1 | grep -E "✘|error|no dep"
  (cd apps/web && bunx vitest run 2>&1 | grep -E "FAIL|Tests|Error|expected|received" | head -60)
  scripts/ci/bff-test-no-skip.sh > /tmp/bff.txt 2>&1; grep -E "^\(fail\)|^bff:|error:" /tmp/bff.txt | head -40
  (cd apps/bff && bun test src/session-store-outage.test.ts src/platform/fatal-errors.test.ts 2>&1 | tail -60)
  for i in $(seq 15); do (cd apps/bff && bun test src/session-store-outage.test.ts 2>&1 | grep -E "^ *[0-9]+ (pass|fail)"); done | sort | uniq -c ;;
mut) python3 tmp293/mut.py ;;
resend)
  old
  for pair in old/old new/new old/new new/old; do
    web=${pair%/*} server=${pair#*/}; dirs() { [ $1 = old ] && echo /tmp/old || echo $root; }
    wd=$(dirs $web) sd=$(dirs $server)
    cp tmp293/resend.test.ts $wd/apps/web/src/resend.test.ts
    filter=(); [ $pair = old/old ] || [ $pair = new/new ] || filter=(-t '다시 보내는 수')
    flush; bff $sd /tmp/bff-$server.log
    (cd $wd/apps/web && BFF_INTERNAL_URL=http://localhost:3002 LABEL="웹 $web·BFF $server" bunx vitest run src/resend.test.ts "${filter[@]}" 2>&1 | grep -E "^\[|FAIL|Error:|Tests" )
    docker unpause $(docker ps -aq --filter publish=6379) 2> /dev/null; stop
    [ $pair = new/new ] && { echo "--- 새 BFF의 로그"; grep -v '"message":"request"' /tmp/bff-new.log | cut -c1-900 | head -40; grep -o '"message":"[a-z_]*"' /tmp/bff-new.log | sort | uniq -c; }
    [ $pair = old/old ] && { echo "--- 옛 BFF의 로그"; grep -o '"message":"[a-z_]*"' /tmp/bff-old.log | sort | uniq -c; }
    if [ $pair = old/old ] || [ $pair = new/new ]; then
      flush; bff $sd /tmp/bff-t.log BFF_RATE_LIMIT_REFRESH_IP=1
      (cd $wd/apps/web && MODE=throttled BFF_INTERNAL_URL=http://localhost:3002 LABEL="웹 $web·BFF $server" bunx vitest run src/resend.test.ts 2>&1 | grep -E "^\[|FAIL|Error:|Tests"); stop
    fi
    rm $wd/apps/web/src/resend.test.ts
  done; echo; cat /tmp/resend.txt ;;
chrome)
  old; (cd /tmp/old && git apply --exclude='docs/*' $root/tmp293/T292.diff) || exit 1; git apply --exclude='docs/*' tmp293/T292.diff || exit 1
  for v in old new; do d=$root; [ $v = old ] && d=/tmp/old; (cd $d/apps/web && bun run build > /tmp/build.log 2>&1) || { tail -40 /tmp/build.log; exit 1; }; done
  for v in old new; do for hosts in "localhost localhost" "app.tooday.test api.tooday.test"; do
    d=$root; [ $v = old ] && d=/tmp/old; set -- $hosts
    echo "=== $v web=$1 api=$2"; flush
    bff $d /tmp/bff-c.log BFF_ALLOWED_ORIGINS=http://$1:3000
    (cd $d/apps/web/.output && PORT=3000 BFF_PUBLIC_URL=http://$2:3002 BFF_INTERNAL_URL=http://localhost:3002 exec node server/index.mjs > /tmp/web.log 2>&1) & sleep 3
    timeout 240 bun tmp293/scenarios.ts http://$1:3000 http://$2:3002 900000 outage || echo FAILED
    docker unpause $(docker ps -aq --filter publish=6379) 2> /dev/null; stop
  done; done ;;
esac
exit 0
