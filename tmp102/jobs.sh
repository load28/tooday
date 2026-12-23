case $1 in
src) cd apps/web/node_modules/@tanstack; echo SRC-BEGIN; tar cz --dereference db/src react-db/src query-db-collection/src 2>/dev/null | base64 -w 200; echo SRC-END; cat db/package.json | grep version ;;
cookies) ap $2; sed -i 's/^    evaluate,$/    evaluate, send,/' scripts/chrome.ts; buildweb; timeout 420 bun --no-install tmp102/cookies.ts $2 $3 ;;
chk) shift; ap "$@"; checks ;;
web) shift; ap "$@"; web ;;
order) probe order ;;
refresh) l=$2; ap $l; (cd apps/bff && exec env NODE_ENV=development BFF_LOG_FORMAT=json DATABASE_URL=$PG_TEST_URL REDIS_URL=$REDIS_TEST_URL BFF_ALLOWED_ORIGINS=http://localhost:3000 BFF_RATE_LIMIT_SIGNUP_IP=100000 BFF_RATE_LIMIT_REFRESH_IP=100000 bun src/index.ts > /tmp/b.log 2>&1) & for i in $(seq 60); do curl -sf localhost:3002/ready > /dev/null && break; sleep 0.5; done; docker update --restart=no $(docker ps -q) > /dev/null; timeout 400 bun --no-install tmp102/refresh.ts $l; tail -c 600 /tmp/b.log ;;
esac
