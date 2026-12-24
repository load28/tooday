#!/usr/bin/env bash
set -uo pipefail
T=apps/web/src/entities/task
old() { git fetch -q --depth=1 origin 5fe5a81b11735459a72ed74530d159667cc1d244; git checkout -q FETCH_HEAD -- $T/synced-rows.ts $T/commands.ts $T/server-cache.ts; }
one() { cp tmp330/$1 $T/tmp330.test.ts; rm -f /tmp/o; (cd apps/web; OUT=/tmp/o timeout ${2:-900} bunx --no-install vitest run src/entities/task/tmp330.test.ts 2>&1 | tail -25); head -c 60000 /tmp/o; rm $T/tmp330.test.ts; }
case $1 in
src) cd $(readlink -f apps/web/node_modules/@tanstack/react-db)/../db; pwd; grep '"version"' package.json; tar cJ --dereference src | base64 -w 200 > /tmp/s; echo SRC-BEGIN; cat /tmp/s; echo SRC-END ;;
new) one $2 ;;
main) old; one $2 ;;
inter) [ $2 = main ] && old; cp tmp330/inter.test.ts $T/tmp330.test.ts; export THIN=$4; rm -f /tmp/w*; for i in 0 1 2 3; do (cd apps/web; SHARD=$((i+$3*4))/$5 OUT=/tmp/w$i timeout 1100 bunx --no-install vitest run src/entities/task/tmp330.test.ts > /tmp/l$i 2>&1) & done; wait; for i in 0 1 2 3; do echo "# $i"; cat /tmp/w$i; grep -E "Error|Unhandled|Duration|Tests " /tmp/l$i | sort | uniq -c | head -8; done ;;
diff) one4() { cp tmp330/inter.test.ts $T/tmp330.test.ts; for i in 0 1 2 3; do (cd apps/web; SHARD=$((i+$2*4))/$((4*$3)) LIST=/tmp/$1.$i OUT=/tmp/w$1$i timeout 1100 bunx --no-install vitest run src/entities/task/tmp330.test.ts > /tmp/l$1$i 2>&1) & done; wait; for i in 0 1 2 3; do head -1 /tmp/w$1$i | sed "s/^/$1 /"; grep -E "Unhandled|Errors " /tmp/l$1$i | sort | uniq -c | head -4; done; cat /tmp/$1.? > /tmp/$1.all; }
  one4 new $2 $3; old; one4 main $2 $3; (cd apps/web; NOSAVE=1 LIST=/tmp/nosave.all OUT=/tmp/wn timeout 300 bunx --no-install vitest run src/entities/task/tmp330.test.ts > /tmp/ln 2>&1); head -1 /tmp/wn | sed 's/^/nosave /'; touch /tmp/nosave.all; python3 tmp330/cmp.py ;;
rand) for a in new main; do [ $a = main ] && old; cp tmp330/rand.test.ts $T/tmp330.test.ts; for i in 0 1 2 3; do (cd apps/web; FROM=$((($2*4+i)*1000000)) BUDGET=$3 OUT=/tmp/r$a$i timeout 900 bunx --no-install vitest run src/entities/task/tmp330.test.ts > /tmp/l$i 2>&1) & done; wait; for i in 0 1 2 3; do sed "s/^/$a /" /tmp/r$a$i | cut -c1-700; grep -E "Unhandled Rej|Errors |^AbortError|^Error" /tmp/l$i | sort | uniq -c | head -5; done; done ;;
mut) python3 tmp330/mutants.py $2 $3 ;;
chrome) [ $2 = main ] && old; (cd apps/web && NODE_ENV=production bun run build 2>&1 | tail -2); if [ $3 = same ]; then H="localhost localhost"; else H="app.tooday.test api.tooday.test"; fi; sed -i 's/timeoutMs = 20_000/timeoutMs = 60_000/' scripts/chrome.ts; timeout 400 bun --no-install tmp330/chrome.ts $2 $H del ;;
dist) cd $(readlink -f apps/web/node_modules/@tanstack/react-db)/../db/dist; grep -rlE 'isCommittingSyncTransactions' . | head; for f in $(grep -rlE 'isCommittingSyncTransactions' . --include=*.js --include=*.cjs | head -2); do grep -nE -A3 'isCommittingSyncTransactions = false' $f | cut -c1-300; grep -nE 'emit\((`|.)truncate' $f | cut -c1-300; done ;;
seeds) [ $2 = main ] && old; [ $3 = a ] && L=2001345,4000451,5000846,5001534,6000405,6000922,7001198,2000758,3000305,14000201,14001070 || L=4001306,5001503,1107,2000864,5001148,5001889,6000977; cp tmp330/rand.test.ts $T/tmp330.test.ts; (cd apps/web; TAIL=400000 SEEDS=$L OUT=/tmp/o timeout 300 bunx --no-install vitest run src/entities/task/tmp330.test.ts > /tmp/l 2>&1); cut -c1-420 /tmp/o; grep -E 'Tests ' /tmp/l ;;
nosecond) S=1; for a in new main; do git checkout -q HEAD -- $T; [ $a = main ] && old; cp tmp330/inter.test.ts $T/tmp330.test.ts; rm -f /tmp/$a.t /tmp/one.t; for e in all one; do rm -f /tmp/$e.list; done
 (cd apps/web; LIST=/tmp/$a.full THIN= ONLYEV='t1 옮김' OUT=/tmp/w1 timeout 500 bunx --no-install vitest run src/entities/task/tmp330.test.ts > /tmp/l1 2>&1); head -1 /tmp/w1; [ $a = main ] && (cd apps/web; NOSECOND=1 LIST=/tmp/main.one OUT=/tmp/w2 timeout 300 bunx --no-install vitest run src/entities/task/tmp330.test.ts > /tmp/l2 2>&1) && head -1 /tmp/w2; done; python3 tmp330/cmp2.py ;;
oneback) for a in new main; do [ $a = main ] && old; cp tmp330/inter.test.ts $T/tmp330.test.ts; (cd apps/web; ARM=$a ONE=19650,19818,20106,20266 OUT=/tmp/w timeout 100 bunx --no-install vitest run src/entities/task/tmp330.test.ts > /tmp/l 2>&1); done; cat /tmp/w ;;
mutmain) old; git show FETCH_HEAD:$T/server-cache.test.ts > $T/server-cache.test.ts; git show FETCH_HEAD:$T/synced-rows.test.ts > $T/synced-rows.test.ts; python3 tmp330/mutants.py 0/1 main ;;
esac
exit 0
