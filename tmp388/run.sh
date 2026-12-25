set -uo pipefail; export NO_COLOR=1
bff() { rm -f /tmp/bff.pid /tmp/lag.txt; (cd apps/bff; DATABASE_URL=$PG_TEST_URL REDIS_URL=$REDIS_TEST_URL BFF_PORT=3002 BFF_ALLOWED_ORIGINS=http://localhost:3000 BFF_LOG_REQUESTS=true BFF_SHUTDOWN_DRAIN_DELAY_MS=0 BFF_READS_PER_USER=16 BFF_RATE_LIMIT_TRPC_USER=10000000 BFF_RATE_LIMIT_TRPC_ANON=1000000 BFF_RATE_LIMIT_SIGNUP_IP=1000 bun --no-env-file --preload ./lag.ts src/index.ts > /tmp/bff.log 2>&1 & echo $! > /tmp/bff.pid)
for i in $(seq 60); do curl -sf localhost:3002/ready >/dev/null && break; sleep .5; done; }
cp tmp388/*.ts apps/bff/; sed -i "s#../docs/tasks/#../../docs/tasks/#" apps/bff/lib.ts
case $1 in
live) for e in identity gzip; do bff; (cd apps/bff; timeout 100 bun live.ts early $e 2>&1 | tail -5); done ;;
probe) (cd apps/bff; timeout 200 bun test ./probe.test.ts 2>&1 | tail -90) ;;
mut) rm apps/bff/{probe.test,live,lib,lag}.ts; python3 tmp388/mut.py "$2" ;;
esac; exit 0
