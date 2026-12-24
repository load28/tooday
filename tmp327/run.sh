#!/usr/bin/env bash
set -uo pipefail
export LABEL=${2:-pr}
[ "$LABEL" = main ] && { git apply -R tmp327/new.diff || exit 1; }
docker update --restart=no $(docker ps -q) > /dev/null
case $1 in
flake) (cd apps/bff; for i in $(seq 25); do NO_COLOR=1 bun test src/app.test.ts > /tmp/f.txt 2>&1; echo "## [flake $LABEL] $i 끝 $? $(grep -E "^ *[0-9]+ (pass|fail)|^Ran" /tmp/f.txt | tr -s ' \n' ' ') 느린 것: $(grep -oE "U\+0000이 있으면\(앞뒤 공백 사이\).*\[[0-9.]+ms\]" /tmp/f.txt | grep -oE "\[[0-9.]+ms\]" | tr '\n' ' ') $(grep -E "\(fail\)" /tmp/f.txt | cut -c1-160 | tr '\n' ' ')"; done) ;;
broken) sed -i "s/  if (!rotated) return null;/  if (!rotated) return userId ? (refreshTokens as never as { issue(id: string): Promise<RefreshToken> }).issue(userId) : null;/" apps/bff/src/modules/auth/renew-session.ts; git diff --stat; export RUNS=400 ONLY=memory,redis; cp tmp327/race.test.ts.txt apps/bff/src/tmp327.test.ts; (cd apps/bff && timeout 1000 bun test src/tmp327.test.ts 2>&1 | grep -E "##|error|fail|pass" | cut -c1-400) ;;
checks) bun run typecheck 2>&1 | grep -E "error|Tasks:|Failed"; bunx --no-install biome check --diagnostic-level=error apps packages docs 2>&1 | tail -20; bun run lint:deps 2>&1 | grep -E "✘|✔|error" | tail; (cd apps/bff && NO_COLOR=1 bun test 2>&1 | grep -E "\(fail\)|^ *[0-9]+ (pass|fail|skip)" | head -40); (cd apps/web && timeout 500 bunx --no-install vitest run 2>&1 | grep -E "Tests|FAIL" | head) ;;
mut) python3 tmp327/mut.py $3 ;;
race) export ONLY=${3:-memory,redis,sql}; cp tmp327/race.test.ts.txt apps/bff/src/tmp327.test.ts; (cd apps/bff && timeout 1000 bun test src/tmp327.test.ts 2>&1 | grep -E "##|error|fail|pass" | cut -c1-900) ;;
stall) timeout 1000 bun --no-install tmp327/stall.ts $LABEL | grep '^## ' ;;
sqlstall) SQLSTORE=1 timeout 600 bun --no-install tmp327/stall.ts "$LABEL SQL저장소" ;;
load) (cd apps/bff && exec env NODE_ENV=development BFF_LOG_FORMAT=json DATABASE_URL=$PG_TEST_URL REDIS_URL=$REDIS_TEST_URL BFF_ALLOWED_ORIGINS=http://localhost:3000 BFF_RATE_LIMIT_SIGNUP_IP=100000 BFF_RATE_LIMIT_REFRESH_IP=100000000 BFF_RATE_LIMIT_TRPC_USER=100000000 BFF_SESSION_CUTOFF_CACHE_TTL_MS=1 bun src/index.ts > /tmp/b.log 2>&1) & for i in $(seq 60); do curl -sf localhost:3002/ready > /dev/null && break; sleep 0.5; done; cp tmp327/load.ts apps/bff/src/tmp327.ts; (cd apps/bff && BUN_CONFIG_MAX_HTTP_REQUESTS=8000 timeout 600 bun --no-install src/tmp327.ts $LABEL 2>&1 | cut -c1-1200); grep -oE '"(message|event|msg)":"[^"]*"' /tmp/b.log | sort | uniq -c | sort -rn | head -8 ;;
chrome) sed -i 's/^    evaluate,$/    evaluate, send,/' scripts/chrome.ts; (cd apps/web && NODE_ENV=production bun run build 2>&1 | tail -2); timeout 1000 bun --no-install tmp327/chrome.ts "#325+$LABEL" $3 ;;
esac
exit 0
