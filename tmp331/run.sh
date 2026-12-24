#!/usr/bin/env bash
set -uo pipefail
arm() { case $1 in main) git apply -R tmp331/pr.diff || exit 1;; both) git apply tmp331/m330.diff || exit 1;; pr) ;; *) python3 tmp331/variant.py $1 || exit 1;; esac; }
web() { (cd apps/web && NO_COLOR=1 timeout 400 bunx --no-install vitest run "$@" 2>&1); }
case $1 in
probe) arm $2; cp tmp331/probe.test.tsx.txt apps/web/src/app/probe331.test.tsx; web src/app/probe331.test.tsx --reporter=verbose | grep -E '^## |✓|×|Error|arning' | cut -c1-900 ;;
t) arm $2; web src/app/task-detail-delete.test.tsx --reporter=verbose | grep -E '✓|×|Tests ' | cut -c1-200 ;;
all) arm $2; bun run typecheck 2>&1 | grep -E 'error|Tasks:'; web --reporter=dot | grep -E 'Tests|FAIL|Error:' | sort -u | head -40 ;;
tmain) git apply -R tmp331/pr.diff || exit 1; web src/app/task-detail-delete.test.tsx --reporter=verbose | grep -E "✓|×|Tests " | sed "s/^/## /" | cut -c1-200 ;;
unit2) for v in $2; do git checkout -q -- apps/web/src; arm $v; cp tmp331/extra.test.tsx.txt apps/web/src/app/extra331.test.tsx; echo "## [$v]"; web src/app/extra331.test.tsx src/app/task-detail-delete.test.tsx --reporter=verbose | grep -E '^ *(✓|×)|Tests ' | sed 's/^/## /' | cut -c1-200; bun run typecheck 2>&1 | grep -E 'error TS' | grep -v 331 | sed 's/^/## /'; done ;;
c2) for v in $2; do git checkout -q -- apps/web/src; arm $v; (cd apps/web && NODE_ENV=production bun run build 2>&1 | tail -1); timeout 400 bun --no-install tmp331/chrome2.ts $v localhost localhost; done ;;
final) (cd apps/web && NODE_ENV=production bun run build 2>&1 | tail -1); if [ $3 = same ]; then H='localhost localhost'; else H='app.tooday.test api.tooday.test'; fi; ONLY=$2 timeout 600 bun --no-install tmp331/final.ts pr $H ;;
mut) python3 tmp331/mut.py ;;
chrome) arm $2; (cd apps/web && NODE_ENV=production bun run build 2>&1 | tail -2); if [ $3 = same ]; then H="localhost localhost"; else H="app.tooday.test api.tooday.test"; fi; timeout 720 bun --no-install tmp331/chrome.ts $2 $H ;;
esac
exit 0
