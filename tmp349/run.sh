#!/usr/bin/env bash
set -uo pipefail
label=$1
[ "$label" = main ] && git checkout b781cb05ad992711defb7cac2cbaa1dec11e5cc7 -- apps/bff/src apps/web/src
(cd apps/web && NODE_ENV=production bun run build 2>&1 | tail -1)
docker update --restart=no $(docker ps -q) > /dev/null
(cd apps/bff && exec env NODE_ENV=development BFF_LOG_FORMAT=json BFF_ACCESS_TTL_MS=90000 DATABASE_URL=$PG_TEST_URL REDIS_URL=$REDIS_TEST_URL BFF_ALLOWED_ORIGINS=http://app.tooday.test:3000 BFF_RATE_LIMIT_SIGNUP_IP=100000 BFF_RATE_LIMIT_TRPC_ANON=100000 BFF_RATE_LIMIT_REFRESH_IP=100000 bun src/index.ts > /tmp/b.log 2>&1) &
for i in $(seq 200); do curl -sf localhost:3002/ready > /dev/null && break; sleep 0.5; done
(cd apps/web/.output && PORT=3000 BFF_PUBLIC_URL=http://api.tooday.test:3002 BFF_INTERNAL_URL=http://localhost:3002 exec node server/index.mjs > /tmp/web.log 2>&1) &
sleep 3
timeout 900 bun --no-install tmp349/sse.ts $label http://app.tooday.test:3000 http://api.tooday.test:3002 $2 $3 idle
echo "## [$label] 로그 $(grep -o '"message":"[a-z_]*"' /tmp/b.log | sort | uniq -c | tr -s ' ' | tr '\n' ';')"
exit 0
