case $1 in
src) cd $(readlink -f apps/web/node_modules/@tanstack/react-db)/../db; pwd; tar cJ --dereference src | base64 -w 200 > /tmp/s; echo SRC-BEGIN; cat /tmp/s; echo; echo SRC-END; grep version package.json ;;
cookies) ap $2; sed -i 's/^    evaluate,$/    evaluate, send,/' scripts/chrome.ts; buildweb; timeout 420 bun --no-install tmp102/cookies.ts $2 $3 ;;
chk) shift; ap "$@"; checks ;;
web) shift; ap "$@"; web ;;
bff) shift; ap "$1"; shift; (cd apps/bff && NO_COLOR=1 timeout 400 bun test "$@" 2>&1 | grep -E '^\(fail\)|error:|^ *[0-9]+ (pass|fail)|Expected|Received' | head -60) ;;
mut) l=$2; ap $l; timeout 660 python3 tmp102/mut.py $l ${3:-0/1} ;;
order) probe order ;;
refresh) l=$2; ap $l; (cd apps/bff && exec env NODE_ENV=development BFF_LOG_FORMAT=json DATABASE_URL=$PG_TEST_URL REDIS_URL=$REDIS_TEST_URL BFF_ALLOWED_ORIGINS=http://localhost:3000 BFF_RATE_LIMIT_SIGNUP_IP=100000 BFF_RATE_LIMIT_REFRESH_IP=100000 bun src/index.ts > /tmp/b.log 2>&1) & for i in $(seq 60); do curl -sf localhost:3002/ready > /dev/null && break; sleep 0.5; done; docker update --restart=no $(docker ps -q) > /dev/null; timeout 400 bun --no-install tmp102/refresh.ts $l; tail -c 600 /tmp/b.log ;;
esac
