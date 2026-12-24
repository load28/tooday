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
esac
exit 0
