case $1 in
src) cd $(readlink -f apps/web/node_modules/@tanstack/react-db)/../db; pwd; grep '"version"' package.json; tar cJ --dereference src | base64 -w 200 > /tmp/s; wc -c /tmp/s; echo SRC-BEGIN; cat /tmp/s; echo; echo SRC-END ;;
chk) shift; ap "$@"; checks ;;
web) shift; ap "$@"; web ;;
esac
case $1 in
pf) ap $2; [ "${3:-0}" != 0 ] && python3 tmp310/pm.py $3; cp tmp310/pfuzz.test.ts apps/web/src/entities/task/tmp310.test.ts; for i in 1 2 3 4; do (cd apps/web; FROM=$((i*10000000+${5:-0})) STEPS=$((12+i*4)) BUDGET=${4:-60} OUT=/tmp/w$i timeout 600 bunx --no-install vitest run src/entities/task/tmp310.test.ts > /tmp/l$i 2>&1) & done; wait; for i in 1 2 3 4; do echo "## [$2 ${3:-}] $i $(cut -c1-900 /tmp/w$i | tr '\n' ' ')"; [ -s /tmp/w$i ] || tail -c 1500 /tmp/l$i; done ;;
pt) ap $2; [ "${3:-0}" != 0 ] && python3 tmp310/pm.py $3; cp tmp310/pfuzz.test.ts apps/web/src/entities/task/tmp310.test.ts; for x in ${4//,/ }; do (cd apps/web; TRACE=${x%:*} STEPS=${x#*:} OUT=/tmp/t bunx --no-install vitest run src/entities/task/tmp310.test.ts > /tmp/l 2>&1); done; cat /tmp/t ;;
esac
case $1 in
mut) ap $2; timeout 660 python3 tmp310/mut.py $2 ${3:-0/1} ;;
esac
case $1 in
limit) ap $2; LV=$3 probe limit | sed "s/^/## [$2] /" | cut -c1-330 ;;
chrome) l=$2; ap $l; python3 - <<'Q'
p='apps/bff/src/platform/user-turns.ts'; s=open(p).read(); a='turn.run(work, signal)'; assert s.count(a)==1
open(p,'w').write(s.replace(a,"turn.run(async () => { if (concurrency > 1) await Bun.sleep(Number(await Bun.file('/tmp/slow').text())); return work(); }, signal)"))
Q
buildweb; timeout 500 bun --no-install tmp310/chrome.ts $l app.tooday.test api.tooday.test ${3:-all} ${4:-} ;;
esac
case $1 in
one) ap $2; probe one | sed "s/^/## [$2] /" ;;
fuzz) l=$2; ap $l; cp tmp310/fuzz.test.ts apps/web/src/entities/task/tmp310.test.ts; export STEPS=25 MID=1 BUDGET=${4:-60}; for i in 1 2 3 4; do (cd apps/web; [ $i -gt 2 ] && export VARY=1; [ $((i%2)) = 0 ] && export INIT=1; FROM=$((i*10000000+$3)) OUT=/tmp/w$i timeout 400 bunx --no-install vitest run src/entities/task/tmp310.test.ts > /tmp/l$i 2>&1) & done; wait; for i in 1 2 3 4; do echo "## [$l] $i $(cut -c1-700 /tmp/w$i | tr '\n' ' ')"; done ;;
esac
