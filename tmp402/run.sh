#!/usr/bin/env bash
set -uo pipefail
export PATH=$PWD/node_modules/.bin:$PWD/apps/web/node_modules/.bin:$PATH NO_COLOR=1
case $1 in
mut) timeout 1000 python3 tmp402/mut.py $2 $3 ;;
unit) [ $2 = main ] && git apply -R tmp402/fix.diff; cp tmp402/caller.test.tsx.txt apps/web/src/shared/ui/caller402.test.tsx; (cd apps/web && vitest run src/shared/ui/caller402.test.tsx --reporter=verbose 2>&1 | grep -E 'CALL|✓|×|Error' | head -60) ;;
hold) [ $2 = main ] && git apply -R tmp402/fix.diff; (cd apps/web && NODE_ENV=production bun run build > /tmp/b 2>&1 || tail -20 /tmp/b); VARIANT=$2 timeout 600 bun test ${4:+-t $4} ./tmp402/$3.test.ts 2>&1 | grep -E 'HOLD|rror|fail|pass|at async' | head -90 ;;
esac
exit 0
