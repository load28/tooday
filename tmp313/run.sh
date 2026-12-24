#!/usr/bin/env bash
set -uo pipefail
T=apps/web/src/entities/task
old() { git fetch -q --depth=1 origin 5fe5a814 2>/dev/null || git fetch -q --depth=50 origin main; git checkout -q FETCH_HEAD -- $T/synced-rows.ts $T/commands.ts $T/server-cache.ts; }
one() { cp tmp313/$1 $T/tmp313.test.${1##*.}; rm -f /tmp/o; (cd apps/web; OUT=/tmp/o timeout 840 bunx --no-install vitest run src/entities/task/tmp313.test.${1##*.} 2>&1 | tail -${2:-25}) ; head -c 60000 /tmp/o; rm $T/tmp313.test.*; }
case $1 in
check) bun run typecheck 2>&1 | grep -E "error|Tasks:"; bunx --no-install biome check --diagnostic-level=error apps packages 2>&1 | tail -40; bun run lint:deps 2>&1 | grep -E "✘|error|no dependency"; (cd apps/web && bunx --no-install vitest run 2>&1 | tail -40) ;;
new) one $2 ;;
main) old; one $2 ;;
mut) python3 tmp313/mutants.py $2 ;;
esac
exit 0
