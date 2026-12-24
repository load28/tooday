#!/usr/bin/env bash
set -uo pipefail
T=apps/web/src/entities/task
ap() { [ $1 = new ] || git apply tmp328/$1.diff || exit 1; }
vt() { (cd apps/web && NO_COLOR=1 timeout 400 bunx --no-install vitest run "$@" 2>&1); }
case $1 in
src) cd $(readlink -f apps/web/node_modules/@tanstack/react-db)/../db; grep '"version"' package.json; sed -n 1,400p src/collection/lifecycle.ts; echo =====SYNC; cat src/collection/sync.ts ;;
mut) python3 tmp328/mut.py $2 ;;
old) cp tmp328/old.test.ts.txt $T/server-cache.test.ts; vt src/entities/task/server-cache.test.ts 2>&1 | grep -E "Tests|✗|×|FAIL|AssertionError|Error:" | sort -u | cut -c1-300 | head -60 ;;
probe) ap $2; cp tmp328/probe.test.ts $T/tmp328.test.ts; vt src/entities/task/tmp328.test.ts | tail -15; sed "s/^/## [$2] /" /tmp/out.txt ;;
again) ap $2; cp tmp328/again.test.ts $T/tmp328.test.ts; vt src/entities/task/tmp328.test.ts | grep Tests; sed "s/^/## [$2] /" /tmp/out.txt ;;
hand) ap $2; [ "$3" = - ] || python3 tmp328/pm.py $3; cp tmp328/hand.test.ts $T/tmp328.test.ts; for i in 1 2 3 4; do (cd apps/web; [ $i = 4 ] && export PRUNE=1; FROM=$((i*10000000+${5:-0})) STEPS=$((8+i*5)) BUDGET=${4:-40} OUT=/tmp/w$i timeout 500 bunx --no-install vitest run src/entities/task/tmp328.test.ts > /tmp/l$i 2>&1) & done; wait; for i in 1 2 3 4; do echo "## [$2 $3] $i $(cut -c1-1500 /tmp/w$i)"; [ -s /tmp/w$i ] || tail -c 1500 /tmp/l$i; done ;;
trace) ap $2; [ "$3" = - ] || python3 tmp328/pm.py $3; cp tmp328/hand.test.ts $T/tmp328.test.ts; for x in ${4//,/ }; do (cd apps/web; [ ${x#*:} = 28 ] && export PRUNE=1; TRACE=${x%:*} STEPS=${x#*:} OUT=/tmp/t bunx --no-install vitest run src/entities/task/tmp328.test.ts > /tmp/l 2>&1); done; cat /tmp/t ;;
chrome) ap $2; python3 - <<'Q'
p='apps/bff/src/platform/user-turns.ts'; s=open(p).read(); a='turn.run(work, signal)'; assert s.count(a)==1
open(p,'w').write(s.replace(a,"turn.run(async () => { if (concurrency > 1) await Bun.sleep(Number(await Bun.file('/tmp/slow').text())); return work(); }, signal)"))
Q
(cd apps/web && NODE_ENV=production bun run build 2>&1 | tail -2); timeout 560 bun --no-install tmp328/${5:-chrome}.ts $2 $([ "$3" = same ] && echo localhost localhost leave || echo app.tooday.test api.tooday.test $3) ${4:-} ;;
esac
exit 0
