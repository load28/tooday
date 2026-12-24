#!/usr/bin/env bash
set -uo pipefail
case $1 in
check) bun run typecheck 2>&1 | grep -E "error|Tasks:"; bunx --no-install biome check apps/bff/src/platform apps/bff/src/migrate.ts apps/bff/src/migrate.test.ts apps/bff/src/index.ts 2>&1 | tail -60; bun run lint:deps 2>&1 | tail -5 ;;
bff) (cd apps/bff && NO_COLOR=1 bun test src 2>&1 | grep -E '^\(fail\)|error:|^ *[0-9]+ (pass|fail|skip)|Expected|Received' | head -80) ;;
mig) (cd apps/bff && NO_COLOR=1 bun test src/platform/db/migrate.test.ts src/migrate.test.ts 2>&1 | tail -140) ;;
mut) python3 tmp342/mut.py "$2" ;;
load) (cd apps/bff && bun src/tmp342-load.ts "$2" "$3" "$4" 2>&1) ;;
stress) for _ in $(seq 8); do (while :; do :; done) & done; for i in $(seq "$2"); do (cd apps/bff && NO_COLOR=1 bun test src/platform/db/migrate.test.ts src/migrate.test.ts 2>&1 | grep -E '^\(fail\)|^ *[0-9]+ (pass|fail)' | tr '\n' ' '); echo; done; kill $(jobs -p) ;;
esac
exit 0
