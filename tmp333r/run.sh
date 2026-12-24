#!/usr/bin/env bash
set -uo pipefail
T=apps/web/src/entities/task
v=$2
case $v in main) cp tmp333r/main-synced-rows.txt $T/synced-rows.ts; cp tmp333r/main-source-rows.txt $T/source-rows.ts;; design) sed -i 's/.filter(({ stamp }) => stamp <= latestCursor)//' $T/source-rows.ts;; esac
case $1 in
fuzz) cp tmp333r/fuzz.test.ts.txt $T/tmp333.test.ts; export STEPS=30 MID=1 PROJ=1 BUDGET=420
  for i in 1 2 3 4; do (cd apps/web; [ $i -gt 2 ] && export VARY=1; [ $((i%2)) = 0 ] && export INIT=1; FROM=$((i*10000000+5550000)) OUT=/tmp/w$i timeout 700 bunx --no-install vitest run src/entities/task/tmp333.test.ts > /tmp/l$i 2>&1) & done; wait ;;
exh) cp tmp333r/exh.test.ts.txt $T/tmp333.test.ts; export SEEDED=$3 DEPTH=$4 PARTS=$5 BUDGET=840
  for i in 1 2 3 4; do (cd apps/web; PART=$(($6*4+i-1)) OUT=/tmp/w$i timeout 1000 bunx --no-install vitest run src/entities/task/tmp333.test.ts > /tmp/l$i 2>&1) & done; wait ;;
esac
for i in 1 2 3 4; do [ -s /tmp/w$i ] && sed "s/^/## $* | /" /tmp/w$i | cut -c1-1500 || tail -30 /tmp/l$i; done
