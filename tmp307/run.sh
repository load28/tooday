#!/usr/bin/env bash
set -uo pipefail
T=$PWD/tmp307
case $1 in
check)
  bun run typecheck 2>&1 | grep -E "error|Tasks:"
  bunx --no-install biome check apps packages scripts docs 2>&1 | tail -120
  bun run lint:deps 2>&1 | tail -5
  scripts/ci/bff-test-no-skip.sh 2>&1 | grep -E "^\(fail\)|bff: |error:|^ *[0-9]+ (pass|fail|skip)" | tail -40 ;;
mut0|mut1) python3 $T/mut.py ${1#mut} ;;
main|new)
  if [ $1 = main ]; then git fetch -q --depth=1 origin main; git worktree add -q /tmp/tree FETCH_HEAD; cd /tmp/tree; git log -1 --oneline; bun install --frozen-lockfile > /dev/null 2>&1; fi
  bun --no-install $T/blip.ts $1 > /tmp/blip.txt 2>&1 & w=$!
  for i in $(seq 40); do [ -f /tmp/proxy-ready ] && break; sleep 0.25; done
  (cd apps/bff && exec env NODE_ENV=development BFF_LOG_FORMAT=json DATABASE_URL=$PG_TEST_URL REDIS_URL=redis://127.0.0.1:6380 BFF_RATE_LIMIT_SIGNUP_IP=100000 BFF_RATE_LIMIT_TRPC_ANON=100000 BFF_RATE_LIMIT_REFRESH_IP=100000 BFF_RATE_LIMIT_LOGIN_IP=100000 bun src/index.ts > /tmp/bff.log 2>&1) &
  wait $w; cat /tmp/blip.txt
  grep -v '"message":"request"' /tmp/bff.log | grep -o '"message":"[^"]*"' | sort | uniq -c | sort -rn | head -20 ;;
esac
exit 0
