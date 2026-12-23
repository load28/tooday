set -uo pipefail
run() {
  python3 tmp302/delay.py
  for rep in 1 2; do for SLOW in 300 1000; do export SLOW
    (cd apps/bff && NODE_ENV=development BFF_LOG_FORMAT=json DATABASE_URL=$PG_TEST_URL REDIS_URL=$REDIS_TEST_URL BFF_RATE_LIMIT_SIGNUP_IP=1000 BFF_ALLOWED_ORIGINS=http://localhost:3000 exec bun src/index.ts > /tmp/bff.log 2>&1) & p=$!
    for i in $(seq 60); do curl -sf localhost:3002/ready >/dev/null && break; sleep 0.5; done
    timeout 170 bun --no-install tmp302/abandoned.ts; kill $p; sleep 1.5
  done; done
  git checkout -q HEAD -- apps/bff/src
}
echo "== new"; run
git fetch -q --depth 1 origin d89185b632e5147d38b35f37e857846ba2d387ef && git checkout -q FETCH_HEAD -- apps/bff/src
echo "== main"; git diff --stat HEAD -- apps/bff/src | tail -1; run
