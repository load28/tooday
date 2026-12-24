#!/usr/bin/env bash
set -uo pipefail
export NO_COLOR=1
A=apps/bff/src/modules/task/adapters
fuzz() { cp tmp328/old-memory.ts.txt $A/old-memory.ts; cp tmp328/fuzz.test.ts.txt apps/bff/src/tmp328-fuzz.test.ts; }
case $1 in
check)
  bun run typecheck 2>&1 | grep -E "error|Tasks:"
  bunx --no-install biome check --diagnostic-level=error apps packages scripts 2>&1 | tail -80
  bunx --no-install biome check --write apps/bff/src > /dev/null 2>&1; git diff
  bun run lint:deps 2>&1 | tail -5
  (cd apps/bff && bun test 2>&1 | grep -E '^\(fail\)|error:|^ *[0-9]+ (pass|fail|skip)|Expected|Received' | head -60) ;;
fuzz) fuzz; (cd apps/bff && SEED=$2 LONG_MS=240000 bun test src/tmp328-fuzz.test.ts 2>&1 | grep -E '##|error|pass|fail' | cut -c1-900) ;;
new) fuzz; timeout 1500 python3 tmp328/mut.py new $2 ;;
main) git fetch -q --depth 1 origin 2442d16efbf5944827a719735ca1063c667f56ed; rm -rf apps/bff/src; git checkout -q FETCH_HEAD -- apps/bff/src; git status --short apps | head -3; timeout 1500 python3 tmp328/mut.py main $2 ;;
esac
exit 0
