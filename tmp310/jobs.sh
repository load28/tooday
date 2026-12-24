T=apps/web/src/entities/task/tmp310.test.ts
case $1 in
chk) checks ;;
web) web ;;
one) probe one ;;
mut) timeout 660 python3 tmp310/mut.py new $2 ;;
hand) ap ${5:-new}; [ $2 = 0 ] || python3 tmp310/pm.py $2; cp tmp310/hand.test.ts $T; for i in 1 2 3 4; do (cd apps/web; [ $i = 4 ] && export PRUNE=1; FROM=$((i*10000000+${4:-0})) STEPS=$((8+i*5)) BUDGET=${3:-40} OUT=/tmp/w$i timeout 500 bunx --no-install vitest run src/entities/task/tmp310.test.ts > /tmp/l$i 2>&1) & done; wait; for i in 1 2 3 4; do echo "## [$2] $i $(cut -c1-1200 /tmp/w$i)"; [ -s /tmp/w$i ] || tail -c 1500 /tmp/l$i; done ;;
fuzz) cp tmp310/fuzz.test.ts $T; export STEPS=25 MID=1 BUDGET=${3:-60}; for i in 1 2 3 4; do (cd apps/web; [ $i -gt 2 ] && export VARY=1; [ $((i%2)) = 0 ] && export INIT=1; FROM=$((i*10000000+$2)) OUT=/tmp/w$i timeout 400 bunx --no-install vitest run src/entities/task/tmp310.test.ts > /tmp/l$i 2>&1) & done; wait; for i in 1 2 3 4; do echo "## $i $(cut -c1-700 /tmp/w$i | tr '\n' ' ')"; done ;;
chrome) python3 - <<'Q'
p='apps/bff/src/platform/user-turns.ts'; s=open(p).read(); a='turn.run(work, signal)'; assert s.count(a)==1
open(p,'w').write(s.replace(a,"turn.run(async () => { if (concurrency > 1) await Bun.sleep(Number(await Bun.file('/tmp/slow').text())); return work(); }, signal)"))
Q
buildweb; timeout 500 bun --no-install tmp310/chrome.ts new app.tooday.test api.tooday.test ${2:-all} ${3:-} ;;
esac
case $1 in
trace) ap ${3:-new}; cp tmp310/hand.test.ts $T; (cd apps/web; PRUNE=1 STEPS=28 TRACE=$2 OUT=/tmp/t bunx --no-install vitest run src/entities/task/tmp310.test.ts > /tmp/l 2>&1); cat /tmp/t ;;
esac
