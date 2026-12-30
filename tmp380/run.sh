#!/usr/bin/env bash
set -uo pipefail
export PATH=$PWD/node_modules/.bin:$PATH
[[ $1 == mut_* ]] && set -- mut names "${1#mut_names_}"
case $1 in
fmt) biome check --write --diagnostic-level=error apps packages scripts 2>&1 | tail -30; git diff; bun run typecheck 2>&1 | grep -E "error|Tasks:"; bun run lint:deps 2>&1 | tail -5 ;;
bff) scripts/ci/bff-test-no-skip.sh 2>&1 | grep -aE '\(fail\)|error:|^ *[0-9]+ (pass|fail|skip)|Ran|skip' | tail -30 ;;
mut) timeout 1000 python3 tmp380/mut.py $2 $3 ;;
diff) git fetch -q --depth=1 origin main && bash tmp380/old.sh && cd apps/bff && NO_COLOR=1 timeout 600 bun test src/tmp380-diff.test.ts 2>&1 | tail -60 | cut -c1-600; TMP380_BREAK=1 NO_COLOR=1 timeout 600 bun test src/tmp380-diff.test.ts 2>&1 | tail -8 | cut -c1-600 ;;
esac
exit 0
