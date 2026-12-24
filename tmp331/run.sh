#!/usr/bin/env bash
set -uo pipefail
arm() { case $1 in main) git apply -R tmp331/pr.diff || exit 1;; both) git apply tmp331/m330.diff || exit 1;; esac; }
web() { (cd apps/web && NO_COLOR=1 timeout 400 bunx --no-install vitest run "$@" 2>&1); }
case $1 in
probe) arm $2; cp tmp331/probe.test.tsx.txt apps/web/src/app/probe331.test.tsx; web src/app/probe331.test.tsx --reporter=verbose | grep -E '^## |✓|×|Error|arning' | cut -c1-900 ;;
t) arm $2; web src/app/task-detail-delete.test.tsx --reporter=verbose | grep -E '✓|×|Tests ' | cut -c1-200 ;;
all) arm $2; bun run typecheck 2>&1 | grep -E 'error|Tasks:'; web --reporter=dot | grep -E 'Tests|FAIL|Error:' | sort -u | head -40 ;;
mut) python3 tmp331/mut.py ;;
chrome) arm $2; (cd apps/web && NODE_ENV=production bun run build 2>&1 | tail -2); if [ $3 = same ]; then H="localhost localhost"; else H="app.tooday.test api.tooday.test"; fi; timeout 720 bun --no-install tmp331/chrome.ts $2 $H ;;
esac
exit 0
