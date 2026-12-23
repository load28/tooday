#!/usr/bin/env bash
set -uo pipefail
root=$PWD; T=$root/tmp293
redis() { docker ps -aq --filter publish=6379; }
flush() { docker exec $(redis) redis-cli flushall > /dev/null; }
bff() { local dir=$1 log=$2; shift 2
  (cd $dir/apps/bff && exec env NODE_ENV=development BFF_LOG_FORMAT=json DATABASE_URL=$PG_TEST_URL REDIS_URL=$REDIS_TEST_URL BFF_ALLOWED_ORIGINS=http://localhost:3000 BFF_RATE_LIMIT_SIGNUP_IP=100000 BFF_RATE_LIMIT_TRPC_ANON=100000 "$@" bun src/index.ts > $log 2>&1) &
  for i in $(seq 60); do curl -sf localhost:3002/ready > /dev/null && break; sleep 0.5; done; }
stop() { pkill -f src/index.ts; pkill -f server/index.mjs; sleep 1; }
dir=$root
case $1 in *-main) git fetch -q --depth=1 origin main && git worktree add -q /tmp/old FETCH_HEAD && (cd /tmp/old && git log --oneline -1 && bun install --frozen-lockfile > /dev/null 2>&1); dir=/tmp/old ;; esac
v=${1#*-}
web() { # 웹 호스트, API 호스트
  bff $dir /tmp/bff-c.log BFF_ALLOWED_ORIGINS=http://$1:3000 BFF_RATE_LIMIT_REFRESH_IP=100000
  (cd $dir/apps/web/.output && PORT=3000 BFF_PUBLIC_URL=http://$2:3002 BFF_INTERNAL_URL=http://localhost:3002 exec node server/index.mjs > /tmp/web.log 2>&1) & sleep 3; }
build() { (cd $dir/apps/web && bun run build > /tmp/build.log 2>&1) || { tail -40 /tmp/build.log; exit 1; }; }
case $1 in
check)
  rm -rf /tmp/t && cp -r tmp293 /tmp/t; bunx biome check --write apps scripts packages 2>&1 | tail -30; git diff -- apps scripts packages
  bun run typecheck 2>&1 | grep -E "error|Tasks:"; bun run lint:deps 2>&1 | grep -E "✘|error|no dep"
  scripts/ci/bff-test-no-skip.sh > /tmp/bff.txt 2>&1; grep -E "^\(fail\)|^bff:|error:| pass$| fail$" /tmp/bff.txt | head -40
  for i in $(seq 15); do (cd apps/bff && bun test src/session-store-outage.test.ts src/platform/retry-read.test.ts src/modules/auth/session-liveness.test.ts 2>&1 | grep -E "^\(fail\)|^ *[0-9]+ (pass|fail)"); done | sort | uniq -c
  echo "--- 시간 제한"; for p in srvx nitro @tanstack/router-core @tanstack/start-server-core @tanstack/react-router; do for d in $(find node_modules/.bun node_modules apps/web/node_modules -maxdepth 6 -type d -path "*node_modules/$p" 2> /dev/null | head -1); do echo "== $d"; grep -rnoE ".{0,80}(requestTimeout|headersTimeout|keepAliveTimeout|idleTimeout|imeoutMs|TIMEOUT|LIFETIME)[^;]{0,80}" $d/dist --include=*.mjs --include=*.js 2> /dev/null | grep -v "\.map" | cut -c1-260 | sort -u -t: -k3 | head -25; done; done ;;
mut*) for i in $(seq 30); do (cd apps/bff && bun test src/platform/retry-read.test.ts 2>&1 | grep -E "^\(fail\)|^ *[0-9]+ (pass|fail)"); done | sort | uniq -c; python3 tmp293/mut.py ;;
blip-*) cp $T/blip.test.ts $dir/apps/web/src/blip.test.ts; flush; bff $dir /tmp/b.log BFF_RATE_LIMIT_REFRESH_IP=100000
  (cd $dir/apps/web && BFF_INTERNAL_URL=http://localhost:3002 LABEL=$v bunx vitest run src/blip.test.ts 2>&1 | grep -E 'FAIL|Error:|Tests'); cat /tmp/blip.txt; grep -o '"message":"[a-z_]*"' /tmp/b.log | sort | uniq -c ;;
chrome-*) build
  for hosts in 'localhost localhost' 'app.tooday.test api.tooday.test'; do set -- $hosts; flush; web $1 $2
    timeout 600 bun $T/screens.ts http://$1:3000 http://$2:3002 "$v $1" || echo FAILED; docker unpause $(redis) 2> /dev/null; stop; done ;;
outage) build
  for hosts in 'localhost localhost' 'app.tooday.test api.tooday.test'; do set -- $hosts; echo "=== web=$1 api=$2"; flush; web $1 $2
    timeout 400 bun $T/scenarios.ts http://$1:3000 http://$2:3002 900000 outage || echo FAILED; docker unpause $(redis) 2> /dev/null; stop; done ;;
resend) cp $T/resend.test.ts apps/web/src/resend.test.ts; flush; bff $root /tmp/b.log
  (cd apps/web && BFF_INTERNAL_URL=http://localhost:3002 LABEL=new bunx vitest run src/resend.test.ts 2>&1 | grep -E "FAIL|Error:|Tests"); docker unpause $(redis) 2> /dev/null; cat /tmp/resend.txt
  grep -v '"message":"request"' /tmp/b.log | cut -c1-600 | head -20; grep -o '"message":"[a-z_]*"' /tmp/b.log | sort | uniq -c ;;
esac
exit 0
