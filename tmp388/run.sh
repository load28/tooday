set -uo pipefail; export NO_COLOR=1
bff() { rm -f /tmp/bff.pid /tmp/lag.txt; (cd apps/bff; DATABASE_URL=$PG_TEST_URL REDIS_URL=$REDIS_TEST_URL BFF_PORT=3002 BFF_ALLOWED_ORIGINS=http://localhost:3000 BFF_LOG_REQUESTS=true BFF_SHUTDOWN_DRAIN_DELAY_MS=0 BFF_READS_PER_USER=16 BFF_RATE_LIMIT_TRPC_USER=10000000 BFF_RATE_LIMIT_TRPC_ANON=1000000 BFF_RATE_LIMIT_SIGNUP_IP=1000 bun --no-env-file --preload ./lag.ts src/index.ts > /tmp/bff.log 2>&1 & echo $! > /tmp/bff.pid)
for i in $(seq 60); do curl -sf localhost:3002/ready >/dev/null && break; sleep .5; done; }
cp tmp388/*.ts apps/bff/; sed -i "s#../docs/tasks/#../../docs/tasks/#" apps/bff/lib.ts
case $1 in
live) nproc; bff; (cd apps/bff; timeout 300 bun live.ts lag 2>&1 | tail -30); grep -m2 task.snapshot /tmp/bff.log | cut -c1-300; (cd apps/bff; timeout 200 bun live.ts stop 2>&1 | tail -20) ;;
probe) (cd apps/bff; timeout 200 bun --no-env-file probe.ts 2>&1 | tail -90) ;;
mut) rm apps/bff/{probe,live,lib,lag}.ts; python3 tmp388/mut.py ;;
esac; exit 0
