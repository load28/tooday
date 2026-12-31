#!/usr/bin/env bash
set -uo pipefail
export PATH=$PWD/node_modules/.bin:$PWD/apps/web/node_modules/.bin:$PATH NO_COLOR=1
S=apps/web/src/features/tasks
case $1 in
tests) for v in main design old v2 mine; do cp tmp393/$v.tsx $S/task-detail-screen.tsx; echo "## $v"; (cd apps/web && vitest run src/features/tasks/task-detail-screen.test.tsx 2>&1 | grep -E '^ +×|Tests|Unhandled|warning' | sort | uniq -c | head -60); done ;;
esc) cp tmp393/esc.test.tsx $S/; for v in main mine; do cp tmp393/$v.tsx $S/task-detail-screen.tsx; echo "## $v"; (cd apps/web && vitest run src/features/tasks/esc.test.tsx 2>&1 | grep -E 'M\||Tests|Error'); done ;;
fuzz) cp tmp393/fuzz.test.tsx tmp393/{main,design,old,v2,mine}.tsx $S/; (cd apps/web && for k in 1 2 3; do (SEED=$k KIND=${3:-} PAIR=$2 vitest run src/features/tasks/fuzz.test.tsx 2>&1 | grep -E 'M\||Error|FAIL|Tests' | head -60 > /tmp/f$k) & done; wait; cat /tmp/f1 /tmp/f2 /tmp/f3) ;;
mut) python3 tmp393/mut.py $2 ;;
all) cp tmp393/mine.tsx $S/task-detail-screen.tsx; git add -A; rm -rf tmp393/*.ts*; biome check --write apps/web/src/features/tasks >/dev/null 2>&1; echo '#FMT'; git diff -- apps; echo '#END'; bun run typecheck 2>&1 | grep -E 'error|Tasks:'; bun run lint:deps 2>&1 | grep -E '✘|error|✔'; biome check apps packages scripts 2>&1 | tail -30; (cd apps/web && vitest run 2>&1 | grep -E 'Tests|Test Files|FAIL|Error:' | head -30) ;;
chrome) for v in main mine; do cp tmp393/$v.tsx $S/task-detail-screen.tsx; (cd apps/web && NODE_ENV=production bun run build > /tmp/b 2>&1 || tail -20 /tmp/b); VARIANT=$v timeout 400 bun test ./tmp393/title.test.ts 2>&1 | grep -E 'M\||rror|fail' | head -60; done ;;
esac
exit 0
