#!/usr/bin/env bash
set -uo pipefail
kind=$1; label=${2:-new}
[ "$label" = main ] && { git apply -R tmp334/new.diff || exit 1; }
case $kind in
chk)
  bun run typecheck 2>&1 | grep -E "error|Tasks:"; bunx --no-install biome check --diagnostic-level=error apps packages scripts 2>&1 | tail -30; bun run lint:deps 2>&1 | grep -E "✘|error|no dependency"
  (cd apps/bff && NO_COLOR=1 bun test 2>&1 | grep -E '^\(fail\)|^\(skip\)|error:|^ *[0-9]+ (pass|fail|skip)' | head -40)
  (cd apps/web && NO_COLOR=1 bunx --no-install vitest run 2>&1 | grep -E 'Tests|FAIL' | head -20) ;;
lint) bunx --no-install biome check --diagnostic-level=error apps packages scripts 2>&1 | tail -40 ;;
mut) timeout 780 python3 tmp334/mut.py "$3" ;;
sse)
  (cd apps/web && NODE_ENV=production bun run build 2>&1 | tail -1)
  docker update --restart=no $(docker ps -q) > /dev/null
  (cd apps/bff && exec env NODE_ENV=development BFF_LOG_FORMAT=json DATABASE_URL=$PG_TEST_URL REDIS_URL=$REDIS_TEST_URL BFF_ALLOWED_ORIGINS=http://app.tooday.test:3000 BFF_RATE_LIMIT_SIGNUP_IP=100000 BFF_RATE_LIMIT_TRPC_ANON=100000 BFF_RATE_LIMIT_REFRESH_IP=100000 bun src/index.ts > /tmp/b.log 2>&1) &
  for i in $(seq 200); do curl -sf localhost:3002/ready > /dev/null && break; sleep 0.5; done
  (cd apps/web/.output && PORT=3000 BFF_PUBLIC_URL=http://api.tooday.test:3002 BFF_INTERNAL_URL=http://localhost:3002 exec node server/index.mjs > /tmp/web.log 2>&1) &
  sleep 3
  timeout 600 bun --no-install tmp334/sse.ts $label http://app.tooday.test:3000 http://api.tooday.test:3002 $3 $4 ${5:-pause}
  echo "## [$label] 로그 $(grep -o '"message":"[a-z_]*"' /tmp/b.log | sort | uniq -c | tr -s ' ' | tr '\n' ';')" ;;
esac
exit 0
