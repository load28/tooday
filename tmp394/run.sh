#!/usr/bin/env bash
set -uo pipefail
B=apps/bff/src; R=$B/modules/task/adapters/sql; export NO_COLOR=1
case $1 in
check)
  cp tmp394/main-sync-reader.txt $R/v-main.ts; cp tmp394/main-sync.txt $B/platform/db/v-main-sync.ts; sed -i "s#platform/db/sync'#platform/db/v-main-sync'#" $R/v-main.ts
  sed 's/cursor >= currentSeq/cursor === currentSeq/' $R/sync-reader.ts > $R/v-m1.ts
  sed 's/currentSeq - pageStart <= limit/currentSeq - cursor <= limit/' $R/sync-reader.ts > $R/v-m2.ts
  sed 's/leftJoin/innerJoin/' $B/platform/db/sync.ts > $B/platform/db/v-m3-sync.ts; sed "s#platform/db/sync'#platform/db/v-m3-sync'#" $R/sync-reader.ts > $R/v-m3.ts
  for v in 1 2 3; do cmp -s $R/sync-reader.ts $R/v-m$v.ts && echo "SAME v$v"; done; cmp -s $B/platform/db/sync.ts $B/platform/db/v-m3-sync.ts && echo SAME3
  cp tmp394/check.txt $B/check394.test.ts; (cd apps/bff && bun test src/check394.test.ts 2>&1 | grep -v '^\s*$' | tail -90) ;;
mut) python3 tmp394/mut.py $2 ;;
bench) cp $R/sync-reader.ts /tmp/n1; cp $B/platform/db/sync.ts /tmp/n2; cp tmp394/bench.txt $B/bench394.test.ts
  for v in T374 main main T374; do if [ $v = main ]; then cp tmp394/main-sync-reader.txt $R/sync-reader.ts; cp tmp394/main-sync.txt $B/platform/db/sync.ts; else cp /tmp/n1 $R/sync-reader.ts; cp /tmp/n2 $B/platform/db/sync.ts; fi
  echo "## $v"; (cd apps/bff; bun test src/bench394.test.ts 2>&1 | grep -E 'BENCH|error|fail'); done ;;
esac
exit 0
