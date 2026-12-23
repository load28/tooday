set -uo pipefail
root=$PWD
git fetch -q --depth 1 origin d89185b632e5147d38b35f37e857846ba2d387ef
cp -a "$root" /tmp/main && (cd /tmp/main && git checkout -q FETCH_HEAD -- apps/bff/src && git diff --stat HEAD -- apps/bff/src | tail -1)
one() { # dir port name
  cd "$1"; python3 tmp302r/delay.py
  export SLOW=1000 P=$2
  (cd apps/bff && NODE_ENV=development BFF_PORT=$2 PORT=$2 BFF_LOG_FORMAT=json DATABASE_URL=$PG_TEST_URL REDIS_URL=$REDIS_TEST_URL BFF_RATE_LIMIT_SIGNUP_IP=1000 BFF_ALLOWED_ORIGINS=http://localhost:3000 exec bun src/index.ts > /tmp/bff$2.log 2>&1) & p=$!
  for i in $(seq 60); do curl -sf localhost:$2/ready >/dev/null && break; sleep 0.5; done
  timeout 170 bun --no-install tmp302r/abandoned.ts > /tmp/out-$3 2>&1; kill $p
}
one "$root" 3102 new & a=$!
sleep 8
one /tmp/main 3103 main & b=$!
wait $a $b
for n in new main; do echo "== $n"; cat /tmp/out-$n; done
