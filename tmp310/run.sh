#!/usr/bin/env bash
set -uo pipefail
root=$PWD; kind=$1; v=$2; d=$root
flush() { docker exec $(docker ps -q --filter publish=6379) redis-cli flushall > /dev/null; }
bff() { local log=$1; shift
  (cd $d/apps/bff && env NODE_ENV=development BFF_LOG_FORMAT=json DATABASE_URL=$PG_TEST_URL REDIS_URL=$REDIS_TEST_URL BFF_ALLOWED_ORIGINS=http://localhost:3000 BFF_RATE_LIMIT_SIGNUP_IP=100000 "$@" bun src/index.ts > $log 2>&1) &
  for i in $(seq 60); do curl -sf localhost:3002/ready > /dev/null && break; sleep 0.5; done; }
if [ $v = old ]; then d=/tmp/old; git fetch -q --depth=1 origin f1c2c6215d612d8839fc8d36ff1fbc06a97ea2b7 && git worktree add -q /tmp/old FETCH_HEAD && (cd /tmp/old && bun install --frozen-lockfile > /dev/null 2>&1); fi
case $kind in
rpc) cp tmp310/blip.test.ts $d/apps/web/src/blip.test.ts; flush; bff /tmp/bff.log
  (cd $d/apps/web && PART=$3 STOPS=${4:-} BFF_INTERNAL_URL=http://localhost:3002 LABEL="$v" bunx vitest run src/blip.test.ts 2>&1 | grep -E "FAIL|Error:|Tests"); cat /tmp/blip.txt
  echo '--- 로그'; grep session_check_failed /tmp/bff.log | cut -c1-300 | head -4; grep -o '"message":"[a-z_]*"' /tmp/bff.log | sort | uniq -c ;;
chrome) (cd $d/apps/web && bun run build > /tmp/build.log 2>&1) || { tail -40 /tmp/build.log; exit 1; }
  flush; bff /tmp/bff.log BFF_ALLOWED_ORIGINS=http://$3:3000
  (cd $d/apps/web/.output && PORT=3000 BFF_PUBLIC_URL=http://$4:3002 BFF_INTERNAL_URL=http://localhost:3002 exec node server/index.mjs > /tmp/web.log 2>&1) & sleep 3
  timeout 400 bun tmp310/screens.ts http://$3:3000 http://$4:3002 "$v $3" || echo FAILED ;;
mut) python3 tmp310/mut.py $v ;;
flake) cd apps/bff; tally() { grep -E "^\(fail\)|^ *[0-9]+ (pass|fail)$" | sed -E 's/ \[.*//' | sort | uniq -c; }
  for i in $(seq $(( $(nproc) * 3 ))); do (while :; do :; done) & done
  echo "== CPU를 다 쓸 때 30번"; for i in $(seq 30); do bun test src/platform/retry-read.test.ts 2>&1; done | tally; kill $(jobs -p) ;;
misc) cp tmp310/race.test.ts apps/bff/src/tmp-race.test.ts; (cd apps/bff && bun test src/tmp-race.test.ts 2>&1 | grep -E "경합|pass|fail"); rm apps/bff/src/tmp-race.test.ts
  cd apps/bff; tally() { grep -E "^\(fail\)|^ *[0-9]+ (pass|fail)$" | sed -E 's/ \[.*//' | sort | uniq -c; }
  echo "== 한가할 때 40번"; for i in $(seq 40); do bun test src/platform/retry-read.test.ts 2>&1; done | tally
  echo "== CPU를 다 쓸 때 40번 ($(nproc)코어)"; for i in $(seq $(( $(nproc) * 3 ))); do (while :; do :; done) & done
  for i in $(seq 40); do bun test src/platform/retry-read.test.ts 2>&1; done | tally
  echo "== 같은 때 세션 테스트 15번"; for i in $(seq 15); do bun test src/session-store-outage.test.ts src/modules/auth/session-liveness.test.ts 2>&1; done | tally; kill $(jobs -p) ;;
esac
exit 0
