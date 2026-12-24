#!/usr/bin/env bash
set -uo pipefail
T=apps/web/src/entities/task
old() { git fetch -q --depth=1 origin 5fe5a814 2>/dev/null || git fetch -q --depth=50 origin main; git checkout -q FETCH_HEAD -- $T/synced-rows.ts $T/commands.ts $T/server-cache.ts; }
one() { cp tmp313/$1 $T/tmp313.test.${1##*.}; rm -f /tmp/o; (cd apps/web; OUT=/tmp/o timeout 840 bunx --no-install vitest run src/entities/task/tmp313.test.${1##*.} 2>&1 | tail -${2:-25}) ; head -c 60000 /tmp/o; rm $T/tmp313.test.*; }
case $1 in
check) bun run typecheck 2>&1 | grep -E "error|Tasks:"; bunx --no-install biome check --diagnostic-level=error apps packages 2>&1 | tail -40; bun run lint:deps 2>&1 | grep -E "✘|error|no dependency"; (cd apps/web && bunx --no-install vitest run 2>&1 | grep -E 'Tests |Files|FAIL|Error|Errors' | tail -30) ;;
new) one $2 ;;
main) old; one $2 ;;
mut) python3 tmp313/mutants.py $2 ;;
fz) [ $2 = main ] && old; cp tmp313/fuzz.test.ts $T/tmp313.test.ts; export STEPS=25 MID=1 STUCK=1 BUDGET=$3; for i in 1 2 3 4; do (cd apps/web; [ $i -gt 2 ] && export VARY=1; [ $((i%2)) = 0 ] && export INIT=1; FROM=$((i*10000000+$4)) OUT=/tmp/w$i timeout 600 bunx --no-install vitest run src/entities/task/tmp313.test.ts > /tmp/l$i 2>&1) & done; wait; for i in 1 2 3 4; do echo "## $i $(cut -c1-900 /tmp/w$i | tr '\n' ' ')"; done ;;
chrome) [ $2 = main ] && old; (cd apps/web && NODE_ENV=production bun run build 2>&1 | tail -2); if [ $3 = same ]; then H="localhost localhost"; else H="app.tooday.test api.tooday.test"; fi; sed -i 's/timeoutMs = 20_000/timeoutMs = 60_000/' scripts/chrome.ts; timeout 400 bun --no-install tmp313/chrome.ts $2 $H save ;;
trace) [ $2 = main ] && old; cp tmp313/fuzz.test.ts $T/tmp313.test.ts; (cd apps/web; STEPS=25 MID=1 STUCK=1 VARY=1 TRACE=30920180 OUT=/tmp/w timeout 200 bunx --no-install vitest run src/entities/task/tmp313.test.ts > /tmp/l 2>&1); grep -c . /tmp/w; grep -n 되돌아 /tmp/w; grep -nE '"t2"|t2|OPEN|CLOSE|PRUNE|delta|MODE|LAT' /tmp/w | cut -c1-420 | grep -v SCREEN | sed 's/^/## /' | tail -80 ;;
esac
exit 0
