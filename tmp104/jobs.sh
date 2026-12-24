case $1 in
src) cd $(readlink -f apps/web/node_modules/@tanstack/react-db)/../db; pwd; tar cJ --dereference src | base64 -w 200 > /tmp/s; echo SRC-BEGIN; cat /tmp/s; echo; echo SRC-END; grep version package.json ;;
one) shift; ap $1; cp tmp104/$2.test.ts apps/bff/src/tmp104.test.ts; (cd apps/bff && NO_COLOR=1 timeout 400 bun test src/tmp104.test.ts 2>&1 | grep -vE '^\s*$|"level"' | tail -${3:-80}) ;;
left) shift; ap $1; cp tmp104/left.test.tsx apps/web/src/app/tmp104.test.tsx; (cd apps/web; OUT=/tmp/o timeout 200 bunx --no-install vitest run src/app/tmp104.test.tsx 2>&1 | grep -E "Tests|FAIL|Error" | head -20); cat /tmp/o ;;
wfile) shift; ap $1; web $2 ;;
wone) shift; ap $1; cp tmp104/$2.test.ts apps/web/src/entities/task/tmp104.test.ts; (cd apps/web; OUT=/tmp/o timeout 400 bunx --no-install vitest run src/entities/task/tmp104.test.ts 2>&1 | tail -${3:-60}); head -c 50000 /tmp/o ;;
cookies) ap $2; sed -i 's/^    evaluate,$/    evaluate, send,/' scripts/chrome.ts; buildweb; timeout 420 bun --no-install tmp104/cookies.ts $2 $3 ;;
chk) shift; ap "$@"; checks ;;
web) shift; ap "$@"; web ;;
bff) shift; ap "$1"; shift; (cd apps/bff && NO_COLOR=1 timeout 400 bun test "$@" 2>&1 | grep -E '^\(fail\)|error:|^ *[0-9]+ (pass|fail)|Expected|Received' | head -60) ;;
mut) l=$2; ap $l; timeout 660 python3 tmp104/mut.py $l ${3:-0/1} ;;
order) probe order ;;
refresh) l=$2; ap $l; (cd apps/bff && exec env NODE_ENV=development BFF_LOG_FORMAT=json DATABASE_URL=$PG_TEST_URL REDIS_URL=$REDIS_TEST_URL BFF_ALLOWED_ORIGINS=http://localhost:3000 BFF_RATE_LIMIT_SIGNUP_IP=100000 BFF_RATE_LIMIT_REFRESH_IP=100000 bun src/index.ts > /tmp/b.log 2>&1) & for i in $(seq 60); do curl -sf localhost:3002/ready > /dev/null && break; sleep 0.5; done; docker update --restart=no $(docker ps -q) > /dev/null; timeout 400 bun --no-install tmp104/refresh.ts $l; tail -c 600 /tmp/b.log ;;
overlap) ap ${2:-main}; (cd apps/bff && exec env NODE_ENV=development BFF_LOG_FORMAT=json DATABASE_URL=$PG_TEST_URL REDIS_URL=$REDIS_TEST_URL BFF_ALLOWED_ORIGINS=http://localhost:3000 BFF_RATE_LIMIT_SIGNUP_IP=100000 BFF_RATE_LIMIT_REFRESH_IP=100000 bun src/index.ts > /tmp/b.log 2>&1) & for i in $(seq 60); do curl -sf localhost:3002/ready > /dev/null && break; sleep 0.5; done; docker update --restart=no $(docker ps -q) > /dev/null; timeout 400 bun --no-install tmp104/overlap.ts; grep -c reuse_detected /tmp/b.log | sed 's/^/## 재사용 알림 /' ;;
sqlcmp) for a in main $2; do ap $a; cp tmp104/sqlcmp.test.ts apps/bff/src/tmp104.test.ts; rm -f /tmp/$a.txt; (cd apps/bff && OUT=/tmp/$a.txt bun test src/tmp104.test.ts 2>&1 | grep -E "pass|fail|error"); done; wc -l /tmp/main.txt /tmp/$2.txt; diff /tmp/main.txt /tmp/$2.txt | cut -c1-400 | head -80; echo "##"; grep -A6 "^# 프로젝트$" /tmp/main.txt | cut -c1-300 ;;
fuzz) l=$2; ap $l; cp tmp104/fuzz.test.ts apps/web/src/entities/task/tmp104.test.ts; export STEPS=25 MID=1 BUDGET=${4:-90}; for i in 1 2 3 4; do (cd apps/web; [ $i -gt 2 ] && export VARY=1; [ $((i%2)) = 0 ] && export INIT=1; FROM=$((i*10000000+$3)) OUT=/tmp/w$i timeout 400 bunx --no-install vitest run src/entities/task/tmp104.test.ts > /tmp/l$i 2>&1) & done; wait; for i in 1 2 3 4; do echo "## [$l] $i $(cut -c1-700 /tmp/w$i | tr '\n' ' ')"; done ;;
dig) l=$2; ap $l; cp tmp104/fuzz.test.ts apps/web/src/entities/task/tmp104.test.ts; export STEPS=25 MID=1 STUCK=${5:-} DIGEST=1 N=${4:-300} BUDGET=400; for i in 1 2 3 4; do (cd apps/web; [ $i -gt 2 ] && export VARY=1; [ $((i%2)) = 0 ] && export INIT=1; FROM=$((i*10000000+$3)) OUT=/tmp/w$i timeout 600 bunx --no-install vitest run src/entities/task/tmp104.test.ts > /tmp/l$i 2>&1) & done; wait; for i in 1 2 3 4; do grep -c '^d ' /tmp/w$i; grep '^d ' /tmp/w$i | sha256sum | sed "s/^/## [$l] $i /"; grep '^d ' /tmp/w$i | awk 'NR%'${6:-50}'==0' | cut -c1-60; done ;;
fz) l=$2; ap $l; cp tmp104/fuzz.test.ts apps/web/src/entities/task/tmp104.test.ts; export STEPS=25 MID=1 STUCK=${5:-} BUDGET=${4:-100}; for i in 1 2 3 4; do (cd apps/web; [ $i -gt 2 ] && export VARY=1; [ $((i%2)) = 0 ] && export INIT=1; FROM=$((i*10000000+$3)) OUT=/tmp/w$i timeout 500 bunx --no-install vitest run src/entities/task/tmp104.test.ts > /tmp/l$i 2>&1) & done; wait; for i in 1 2 3 4; do echo "## [$l stuck=$STUCK] $i $(cut -c1-900 /tmp/w$i | tr '\n' ' ')"; tail -3 /tmp/l$i | grep -i error; done ;;
time) l=$2; ap $l; for t in limit open; do probe $t | sed "s/^/## [$l $t] /" | cut -c1-330; done ;;
chrome) l=$2; ap $l; sed -i 's/timeoutMs = 20_000/timeoutMs = 60_000/' scripts/chrome.ts; python3 - <<'Q'
p='apps/bff/src/platform/user-turns.ts'; s=open(p).read(); a='turn.run(work, signal)'; assert s.count(a)==1
open(p,'w').write(s.replace(a,"turn.run(async () => { if (concurrency > 1) await Bun.sleep(Number(await Bun.file('/tmp/slow').text())); return work(); }, signal)"))
Q
buildweb; if [ $3 = same ]; then H="localhost localhost"; else H="app.tooday.test api.tooday.test"; fi; timeout 500 bun --no-install tmp104/chrome.ts $l $H ${4:-all} ${5:-} ;;
esac
