#!/usr/bin/env bash
set -uo pipefail
root=$PWD
git fetch -q --depth=1 origin main && git worktree add -q /tmp/old FETCH_HEAD && (cd /tmp/old && git log -1 --format=%h && bun install --frozen-lockfile > /dev/null 2>&1)
start() {
  (cd $1/apps/bff && env NODE_ENV=development BFF_LOG_FORMAT=json BFF_PORT=$2 DATABASE_URL=$PG_TEST_URL REDIS_URL=$REDIS_TEST_URL BFF_ALLOWED_ORIGINS=http://localhost:3000 \
    BFF_RATE_LIMIT_SIGNUP_IP=100000 BFF_RATE_LIMIT_TRPC_ANON=100000 BFF_RATE_LIMIT_TRPC_USER=100000 BFF_RATE_LIMIT_LOGIN_IP=100000 BFF_RATE_LIMIT_LOGIN_EMAIL_IP=100000 BFF_RATE_LIMIT_REFRESH_IP=100000 BFF_RATE_LIMIT_REAUTH_USER=100000 \
    bun src/index.ts > $3 2>&1) &
  for i in $(seq 60); do curl -sf localhost:$2/ready > /dev/null && return; sleep 0.5; done; tail -20 $3
}
start $root 3002 /tmp/bff-new.log; start /tmp/old 3003 /tmp/bff-old.log
timeout 300 bun tmp312/http.ts || { echo "실패 $?"; tail -5 /tmp/bff-new.log; }
cp tmp312/oldweb.test.ts /tmp/old/apps/web/src/oldweb.test.ts
(cd /tmp/old/apps/web && bunx vitest run src/oldweb.test.ts 2>&1 | tail -60)
