#!/usr/bin/env bash
set -uo pipefail
export PATH=$PWD/node_modules/.bin:$PWD/apps/web/node_modules/.bin:$PATH NO_COLOR=1
S=apps/web/src/features/tasks
case $1 in
tests) for v in main design old mine; do cp tmp393/$v.tsx $S/task-detail-screen.tsx; echo "## $v"; (cd apps/web && vitest run src/features/tasks/task-detail-screen.test.tsx 2>&1 | grep -E '^ +×|Tests  |Unhandled'); done ;;
esc) cp tmp393/esc.test.tsx $S/; for v in main mine; do cp tmp393/$v.tsx $S/task-detail-screen.tsx; echo "## $v"; (cd apps/web && vitest run src/features/tasks/esc.test.tsx 2>&1 | grep -E 'M\||Tests  |Error'); done ;;
repeat) for i in 1 2 3 4 5 6 7 8; do (cd apps/web && vitest run src/features/tasks/task-detail-screen.test.tsx 2>&1 | grep -E '^ +×|Tests  '); done ;;
mut) python3 tmp393/mut38.py $2 8 ;;
all) git add -A; rm -rf tmp393; biome check --write apps/web/src/features/tasks >/dev/null 2>&1; echo '#FMT'; git diff -- apps; echo '#END'; bun run typecheck 2>&1 | grep -E 'error|Tasks:'; bun run lint:deps 2>&1 | grep -E '✘|error|✔'; biome check apps packages scripts 2>&1 | grep -E 'Checked|Found|━' | tail -30; (cd apps/web && vitest run 2>&1 | grep -E 'Tests  |Test Files|FAIL|Error:' | head -30) ;;
esac
exit 0
