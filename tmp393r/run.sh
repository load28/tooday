#!/usr/bin/env bash
set -uo pipefail
export PATH=$PWD/node_modules/.bin:$PWD/apps/web/node_modules/.bin:$PATH NO_COLOR=1
S=apps/web/src/features/tasks
case $1 in
tests) for v in main nul mine; do cp tmp393r/$v.tsx $S/task-detail-screen.tsx; echo "## $v"; (cd apps/web && tsc --noEmit | grep -E 'error TS' | head -5; vitest run src/features/tasks/task-detail-screen.test.tsx 2>&1 | grep -E '^ +×|Tests|Unhandled' | head -40); done ;;
model) cp tmp393r/model.test.tsx tmp393r/{main,nul,mine}.tsx $S/; (cd apps/web && vitest run src/features/tasks/model.test.tsx -t cases 2>&1 | grep -E 'M\||Error|Tests'; for k in 1 2 3 4; do (SEED=$k VARIANT=$2 vitest run src/features/tasks/model.test.tsx -t fuzz 2>&1 | grep -E 'M\||Error|FAIL|Tests' > /tmp/f$k) & done; wait; cat /tmp/f1 /tmp/f2 /tmp/f3 /tmp/f4) ;;
better) python3 tmp393r/better.py; for v in main mine; do cp tmp393r/$v.tsx $S/task-detail-screen.tsx; echo "## $v"; (cd apps/web && vitest run src/features/tasks/task-detail-screen.test.tsx 2>&1 | grep -E '^ +×|Tests|Unhandled' | head -40); done; echo '## 기다림만 고침'; python3 tmp393r/mut.py 0 1 some ;;
mut) python3 tmp393r/mut.py $2 8 ;;
chrome) for v in main mine; do cp tmp393r/$v.tsx $S/task-detail-screen.tsx; (cd apps/web && NODE_ENV=production bun run build > /tmp/b 2>&1 || tail -20 /tmp/b); VARIANT=$v timeout 500 bun test ./tmp393r/title.test.ts 2>&1 | grep -E 'M\||rror|fail' | head -60; done ;;
esac
exit 0
