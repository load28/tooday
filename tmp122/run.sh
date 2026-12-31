#!/usr/bin/env bash
set -uo pipefail
export PATH=$PWD/node_modules/.bin:$PWD/apps/web/node_modules/.bin:$PWD/apps/bff/node_modules/.bin:$PATH
ap() { for d in ${1//+/ }; do [ $d = main ] || git apply --index tmp122/$d.diff || exit 1; done; }
case $1 in
bff) ap $2; shift 2; (cd apps/bff && NO_COLOR=1 timeout 700 bun test "$@" 2>&1 | grep -aE '^\(fail\)|error:|^ *[0-9]+ (pass|fail)|Expected|Received' | head -80) ;;
all) ap $2; biome check --write --diagnostic-level=error apps packages scripts >/dev/null 2>&1; echo "#FMT"; git diff; echo "#END"; bun run typecheck 2>&1 | grep -E 'error|Tasks:'; bun run lint:deps 2>&1 | grep -E '✘|error'; biome check apps packages scripts 2>&1 | tail -30 ;;
web) ap $2; shift 2; (cd apps/web && timeout 500 vitest run "$@" 2>&1 | grep -E 'Tests|FAIL|Error:|❯ src' | sort | uniq | head -60) ;;
mut) [ ! -f tmp122/$2.diff ] || ap $2; timeout 1000 python3 tmp122/mut.py $2 ${3:-0/1} ;;
screens) ap $2; bun test ./scripts/chrome.test.ts ./scripts/signed-in-screens.test.ts 2>&1 | grep -v ssr_route_failed | cut -c1-300 | grep -E 'pass$|fail|rror|xpected|eceived' | head -40 ;;
chrome) t=$2; for v in ${@:3}; do git reset -q --hard; git clean -fdq apps; python3 tmp122/v.py $v || exit 1; (cd apps/web && NODE_ENV=production bun run build > /tmp/b 2>&1 || tail -20 /tmp/b); VARIANT=$v timeout 400 bun test ./tmp122/$t.test.ts 2>&1 | grep -E 'M\||rror|fail' | head -80; done ;;
kind) for d in main T396; do git reset -q --hard; git clean -fdq apps; ap $d; sed -i "s/  v.object({ kind: v.literal('projects') }),/&\n  v.object({ kind: v.literal('unfinished') }),/" packages/shared/src/sync.ts; for a in bff web; do echo "M|$d $a: $(cd apps/$a && tsc --noEmit 2>&1 | grep -c 'error TS') 오류 $(cd apps/$a && tsc --noEmit 2>&1 | grep 'error TS' | cut -c1-140 | tr '\n' ';')"; done; done ;;
images) ap $2; docker build -q -f apps/bff/Dockerfile -t tooday-bff . 2>&1 | tail -3; docker build -q -f apps/web/Dockerfile -t tooday-web . 2>&1 | tail -3; DATABASE_URL=$PG_TEST_URL REDIS_URL=$REDIS_TEST_URL bun scripts/ci/check-production-images.ts tooday-bff tooday-web 2>&1 | cut -c1-400 | sed 's/^/M|/' | head -60 ;;
ci) ap $2; bun test ./scripts 2>&1 | grep -aE '\(fail\)|^ *[0-9]+ (pass|fail)|rror' | head -40 ;;
esac
exit 0
