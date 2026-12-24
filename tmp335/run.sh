#!/usr/bin/env bash
set -uo pipefail
kind=$1; shift
main() { git fetch -q --depth 1 origin main && git checkout -q FETCH_HEAD -- apps/bff/src/index.ts apps/bff/src/platform/db; }
case $kind in
  checks) bun run typecheck 2>&1 | grep -E "error|Tasks:"; bunx --no-install biome check . 2>&1 | tail -40; bun run lint:deps 2>&1 | tail -5; bun test ./scripts/ci/check-app-connection-limit.test.ts 2>&1 | tail -5; (cd apps/bff && NO_COLOR=1 bun test src 2>&1 | grep -E '\(fail\)|error:|^ *[0-9]+ (pass|fail|skip)|Expected|Received|^Ran' | head -40) ;;
  repeat) cd apps/bff; for i in $(seq 25); do NO_COLOR=1 bun test src/index.test.ts src/platform/db/postgres.test.ts -t T335 2>&1 | grep -E '\(fail\)|^ *[0-9]+ (pass|fail)' | tr '\n' ' '; done; echo; NO_COLOR=1 bun test src/index.test.ts -t T335 2>&1 | tail -12 ;;
  mut) timeout 1400 python3 tmp335/mut.py ;;
  load) label=$1; shift; docker update --restart=no $(docker ps -q) > /dev/null; [ $label = main ] && main; for s in "$@"; do IFS=: read -r a b c <<< "$s"; timeout 200 bun --no-install tmp335/load.ts $label $a $b ${c:-usual} 2>&1 | grep -vE '^\s*$' | tail -40; docker start $(docker ps -aq) > /dev/null; sleep 3; done ;;
esac
exit 0
