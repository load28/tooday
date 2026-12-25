export NO_COLOR=1; git apply --index tmp117/T372.diff; cp tmp117/bff-load.ts apps/bff/load.ts; cp tmp117/chrome.ts apps/bff/chrome.ts
(cd apps/bff; DATABASE_URL=$PG_TEST_URL REDIS_URL=$REDIS_TEST_URL BFF_PORT=3002 BFF_ALLOWED_ORIGINS=http://localhost:3000 BFF_LOG_REQUESTS=false BFF_READS_PER_USER=16 BFF_RATE_LIMIT_TRPC_USER=1000000 BFF_RATE_LIMIT_TRPC_ANON=1000000 BFF_RATE_LIMIT_SIGNUP_IP=100 bun --no-env-file src/index.ts > /tmp/bff.log 2>&1 &)
for i in $(seq 60); do curl -sf localhost:3002/ready >/dev/null && break; sleep .5; done
(cd apps/bff && timeout 200 bun load.ts 2>&1 | tail -40); tail -3 /tmp/bff.log | cut -c1-400
