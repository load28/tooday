#!/usr/bin/env bash
set -uo pipefail
T=apps/web/src/entities/task
BASE=10daa25
use() { [ "$1" = new ] && return; git checkout -q ${BASE:0:7} -- $T || exit 1; git rm -qf --cached $T/sync-cursor.ts $T/sync-cursor.test.ts; rm $T/sync-cursor*; }
web() { (cd apps/web && timeout ${LIMIT:-300} bunx --no-install vitest run "$@" 2>&1); }
brief() { grep -E 'Tests|FAIL|Error:|❯ src' | sort -u | head -60; }
probe() { cp tmp306/$1.test.ts $T/tmp306.$1.test.ts; }
four() { for i in 1 2 3 4; do env OUT=/tmp/w$i $(eval echo "$2") bash -c "cd apps/web && timeout 700 bunx --no-install vitest run src/entities/task/tmp306.$1.test.ts" > /tmp/l$i 2>&1 & done; wait; for i in 1 2 3 4; do echo "--- $i"; brief < /tmp/l$i; cut -c1-1800 /tmp/w$i; done; }
case $1 in
check)
  bun run typecheck 2>&1 | grep -E "error|Tasks:"
  bunx --no-install biome check --diagnostic-level=error apps packages scripts docs 2>&1 | tail -80
  bun run lint:deps 2>&1 | grep -E "✘|error|no dep"
  web | brief ;;
fmt) bunx --no-install biome check --write apps packages scripts 2>&1 | tail -3; echo FMT-BEGIN; git diff -- apps | base64 -w 200; echo FMT-END ;;
walkexh) use $2; probe walk; export DEPTH=4 BUDGET=560; four walk 'PART=$((i-1))/4' ;;
walkrand) use $2; probe walk; export BUDGET=${4:-420}; four walk "RAND=\$((i*7919+$3))" ;;
walklate) use $2; probe walk; export LATE=1 BUDGET=${4:-420}; four walk "RAND=\$((i*7919+$3))" ;;
fuzz) use $2; probe fuzz; export BUDGET=${4:-420} STEPS=25 MID=1; four fuzz "FROM=\$((i*10000000+$3)) \$([ \$i -gt 2 ] && echo VARY=1) \$([ \$((i%2)) = 0 ] && echo INIT=1)" ;;
fuzzn) use $2; probe fuzz; export BUDGET=600 STEPS=25 MID=1 N=$4 VARY=1; four fuzz "FROM=\$((i*10000000+$3))" ;;
trace) use $2; probe fuzz; export TRACE=$3 STEPS=25 MID=1 OUT=/tmp/f; env ${4:-X=1} ${5:-X=1} bash -c "cd apps/web && bunx --no-install vitest run src/entities/task/tmp306.fuzz.test.ts" 2>&1 | brief; cut -c1-420 /tmp/f | tail -${6:-400} ;;
limit) use $2; probe limit; probe open; export OUT=/tmp/o; web src/entities/task/tmp306 | brief; cat /tmp/o ;;
crossrand) use $2; probe cross; export BUDGET=${4:-60}; [ -n "${5:-}" ] && export OPS=$5; four cross "RAND=\$((i*7919+$3))" ;;
crossexh) use $2; probe cross; export OPS=${5:-open,move1,away2,del2,serveR,answerR,serveR2,answerR2,failR,prune} DEPTH=$3 BUDGET=${4:-60} STARTS=${6:-plain,missed,ssr}; four cross 'PART=$((i-1))/4' | grep -v '길이 [1-5]까지' ;;
seedrand) python3 tmp306/mut.py 0/0 "$2" || exit 1; probe cross; export BUDGET=$4 OPS=$3; four cross 'RAND=$((i*7919))' ;;
seeded) python3 tmp306/mut.py 0/0 "$2" || exit 1; probe cross; probe fuzz; export BUDGET=60; four cross 'RAND=$((i*7919))' | grep -E '긴|Error' | cut -c1-700; export OPS=open,move1,away2,del2,serveR,answerR,serveR2,answerR2,failR,prune DEPTH=7; four cross 'PART=$((i-1))/4' | grep -E '끝|중단' | cut -c1-500; unset OPS; export STEPS=25 MID=1 VARY=1; four fuzz 'FROM=$((i*10000000))' | grep -E '"n"' ;;
mut) python3 tmp306/mut.py $2 ${3:-} ;;
chrome) use $2; python3 - <<'Q'
p='apps/bff/src/platform/user-turns.ts'; s=open(p).read(); a='turn.run(work, signal)'; assert s.count(a)==1
open(p,'w').write(s.replace(a,"turn.run(async () => { if (concurrency > 1) await Bun.sleep(Number(await Bun.file('/tmp/slow').text())); return work(); }, signal)"))
Q
  (cd apps/web && bun run build > /tmp/build.log 2>&1) || { tail -40 /tmp/build.log; exit 1; }
  if [ "$3" = same ]; then H="localhost localhost"; else H="app.tooday.test api.tooday.test"; fi
  timeout 600 bun tmp306/chrome.ts $2 $H ${4:-all} ${5:-} || echo FAILED ;;
esac
exit 0
