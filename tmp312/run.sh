#!/usr/bin/env bash
set -uo pipefail
if [ $1 = mut ]; then python3 tmp312/mut.py $2; exit 0; fi
bun run typecheck 2>&1 | grep -E "error|Tasks:"; bunx --no-install biome check --diagnostic-level=error apps packages scripts 2>&1 | tail -20
NO_COLOR=1 scripts/ci/bff-test-no-skip.sh 2>&1 | grep -E '^\(fail\)|error:|^bff:'
exit 0
