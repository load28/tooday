#!/usr/bin/env bash
set -uo pipefail
B=apps/bff/src; R=$B/modules/task/adapters/sql; export NO_COLOR=1
case $1 in
fmt) bunx() { false; }; node_modules/.bin/biome check --write --diagnostic-level=error apps packages scripts 2>&1 | tail -20; echo "## diff"; git diff; bun run typecheck 2>&1 | grep -E "error|Tasks:"; bun run lint:deps 2>&1 | tail -5 ;;
full) (cd apps/bff && bun test 2>&1 | grep -aE '^\(fail\)|error:|^ *[0-9]+ (pass|fail|skip)' | head -60) ;;
check) export SEED=$2; cp tmp374/main-sync-reader.txt $R/main-sync-reader.ts; cp tmp374/main-sync.txt $B/platform/db/main-sync.ts; sed -i "s#platform/db/sync'#platform/db/main-sync'#" $R/main-sync-reader.ts
  cp tmp374/check.txt $B/check374.test.ts; (cd apps/bff && bun test src/check374.test.ts 2>&1 | grep -vE '^\s*$' | tail -120) ;;
mut) python3 tmp374/mut.py $2 ;;
bench) cp $R/sync-reader.ts /tmp/n1; cp $B/platform/db/sync.ts /tmp/n2; cp tmp374/bench.txt $B/bench374.test.ts
  for v in main T374 T374 main main T374; do if [ $v = main ]; then cp tmp374/main-sync-reader.txt $R/sync-reader.ts; cp tmp374/main-sync.txt $B/platform/db/sync.ts; else cp /tmp/n1 $R/sync-reader.ts; cp /tmp/n2 $B/platform/db/sync.ts; fi
  echo "## $v"; (cd apps/bff; bun test src/bench374.test.ts 2>&1 | grep -E 'BENCH|error|fail'); done ;;
esac
exit 0
