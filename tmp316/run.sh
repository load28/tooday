#!/usr/bin/env bash
set -uo pipefail
old() {
  git archive "$BASE" apps/web/src/entities/task | tar x -C /tmp
  cp -r /tmp/apps/web/src/entities/task apps/web/src/entities/task-main
  rm apps/web/src/entities/task-main/*.test.ts*
  sed -i 's#@/entities/task/#@/entities/task-main/#g' apps/web/src/entities/task-main/*
  cp tmp316/cmp.test.ts apps/web/src/entities/tmp316.test.ts
}
case $1 in
checks) bun run typecheck 2>&1 | grep -E "error|Tasks:|Failed"; bunx --no-install biome check --diagnostic-level=error apps packages scripts docs 2>&1 | tail -30; bun run lint:deps 2>&1 | tail -5; (cd apps/web && timeout 400 bunx --no-install vitest run 2>&1 | grep -E 'Tests|Test Files|FAIL|Error:' | head -40) ;;
cmp) old; for i in 1 2 3 4; do (cd apps/web; SELF=${4:-} BUDGET=$3 FROM=$((i*1000000+$2)) OUT=/tmp/w$i timeout 800 bunx --no-install vitest run src/entities/tmp316.test.ts > /tmp/l$i 2>&1) & done; wait; for i in 1 2 3 4; do cat /tmp/w$i || tail -30 /tmp/l$i; done ;;
full) python3 tmp316/full.py $2 ;;
dep) for f in task-sync source-rows; do printf "import '@/entities/task/$f';\n" > apps/web/src/features/tasks/tmp316.ts; bun run lint:deps 2>&1 | grep -E 'error|violation'; done ;;
mut) old; timeout 1500 python3 tmp316/muts.py $2 ;;
esac
exit 0
