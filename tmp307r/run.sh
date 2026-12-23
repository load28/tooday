#!/usr/bin/env bash
set -uo pipefail
T=$PWD/tmp307r
case "$1" in mut?) python3 "$T/mut.py" "${1#mut}"; exit 0 ;; esac
tree=$PWD
if [ "$1" = main ]; then git fetch -q --depth=1 origin 361ce8bd8b8b388114268d0f96e7267ab0c9c6a7; git worktree add -q /tmp/tree FETCH_HEAD; cd /tmp/tree; git log -1 --oneline; bun install --frozen-lockfile > /dev/null 2>&1; fi
mkdir -p apps/bff/src/tmp307r && cp "$T/matrix.ts" "$T/race.ts" apps/bff/src/tmp307r/
echo "=== MATRIX $1"
(cd apps/bff && bun --no-install src/tmp307r/matrix.ts 2>&1 | sed 's/^/M| /')
echo "=== SSE $1"
(cd apps/bff && exec env NODE_ENV=development BFF_LOG_FORMAT=json DATABASE_URL="$PG_TEST_URL" REDIS_URL="$REDIS_TEST_URL" BFF_RATE_LIMIT_SIGNUP_IP=100000 bun src/index.ts > /tmp/bff.log 2>&1) &
timeout 420 bun --no-install "$T/sse.ts" "$1" 2>&1
[ "$1" = new ] && (cd apps/bff && timeout 120 bun --no-install src/tmp307r/race.ts 2>&1 | tail -20)
tail -5 /tmp/bff.log | cut -c1-300
exit 0
