set -uo pipefail; export NO_COLOR=1
bff() { rm -f /tmp/bff.pid; (cd apps/bff; DATABASE_URL=$PG_TEST_URL REDIS_URL=$REDIS_TEST_URL BFF_PORT=3002 BFF_ALLOWED_ORIGINS=http://localhost:3000 BFF_LOG_REQUESTS=${LOGR:-false} BFF_READS_PER_USER=16 BFF_RATE_LIMIT_TRPC_USER=10000000 BFF_RATE_LIMIT_TRPC_ANON=1000000 BFF_RATE_LIMIT_SIGNUP_IP=1000 bun --no-env-file src/index.ts > /tmp/bff.log 2>&1 & echo $! > /tmp/bff.pid)
for i in $(seq 60); do curl -sf localhost:3002/ready >/dev/null && break; sleep .5; done; }
case $1 in
check) node_modules/.bin/biome check apps packages docs scripts --diagnostic-level=error 2>&1 | tail -30; bun run typecheck 2>&1 | grep -E 'error|Tasks:'; bun run lint:deps 2>&1 | tail -3; (cd apps/bff; bun test src/compressed-lists.test.ts 2>&1 | tail -30); python3 tmp372/mut.py ;;
cut) cp tmp372/*.ts apps/bff/; bff; sed -i "s#../docs/tasks/#../../docs/tasks/#" apps/bff/lib.ts; (cd apps/bff; bun cut.ts); node tmp372/cut.mjs; grep -E '\[(warn|error)\]' /tmp/bff.log | cut -c1-200 ;;
size) cp tmp372/*.ts apps/bff/; bff; nproc; sed -i "s#../docs/tasks/#../../docs/tasks/#" apps/bff/lib.ts; (cd apps/bff; timeout 900 bun size.ts 2>&1 | grep -vE '^\s*$' | tail -60); tail -3 /tmp/bff.log | cut -c1-300 ;;
facts) cp tmp372/*.ts apps/bff/; bff; sed -i "s#../docs/tasks/#../../docs/tasks/#" apps/bff/lib.ts; (cd apps/bff; timeout 600 bun facts.ts 2>&1 | tail -90); node tmp372/web.mjs; echo "BFF 로그 오류:"; grep -ciE 'error|warn' /tmp/bff.log; grep -iE 'error' /tmp/bff.log | cut -c1-300 | sort | uniq -c | head ;;
screens) timeout 700 bun test ./scripts/signed-in-screens.test.ts 2>&1 | tail -60 ;;
esac; exit 0
