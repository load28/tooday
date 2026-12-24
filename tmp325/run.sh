#!/usr/bin/env bash
set -uo pipefail
units() { (cd apps/web && timeout 300 bunx --no-install vitest run "$@" 2>&1 | grep -E 'Tests|FAIL|Error:' | sort -u | head -40); NO_COLOR=1 bun test ./scripts/ci/production-images.test.ts 2>&1 | grep -E "\(fail\)|error:|^ *[0-9]+ (pass|fail)" | head -30; }
screens() { NO_COLOR=1 timeout 600 bun test ./scripts/signed-in-screens.test.ts 2>&1 | grep -vE '^(\$|vite|\.output)' | grep -E "\((pass|fail)\)|error:|^ *[0-9]+ (pass|fail)" | cut -c1-600 | head -90; }
buildweb() { (cd apps/web && NODE_ENV=production bun run build 2>&1 | tail -2); }
case $1 in
format) bunx --no-install biome check --write scripts > /dev/null 2>&1; git diff -- scripts ;;
seat) timeout 200 bun --no-install tmp325/seat.ts 2>&1 | grep -E '##|rror' | head -40 ;;
checks) google-chrome --version; bun run typecheck 2>&1 | grep -E "error|Tasks:"; bunx --no-install biome check apps packages scripts docs 2>&1 | tail -60; bun run lint:deps 2>&1 | tail -5; units ;;
screens) for i in $(seq $2); do docker exec $(docker ps -q --filter publish=6379) redis-cli flushall; screens; done ;;
mut) python3 tmp325/mut.py $2; git diff --stat; units src/app/security-headers.test.ts; screens ;;
measure) if [ $2 != nostore ]; then git apply -R tmp325/nostore.diff || exit 1; fi; [ $2 = reload ] && { git apply tmp325/reload.diff || exit 1; }; buildweb; timeout 780 bun --no-install tmp325/measure.ts $2 $3 $4 $5 ;;
esac
exit 0
