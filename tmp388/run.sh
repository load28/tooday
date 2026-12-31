#!/usr/bin/env bash
set -uo pipefail
export PATH=$PWD/node_modules/.bin:$PATH
case $1 in
checks) bun run typecheck 2>&1 | grep -E 'error|Tasks:'; bun run lint:deps 2>&1 | tail -5; biome check apps packages docs 2>&1 | tail -80; biome check --write apps/bff >/dev/null 2>&1; echo '#FMT'; git diff ;;
bff) (cd apps/bff && NO_COLOR=1 bun test src 2>&1 | grep -aE '^\(fail\)|error:|^ *[0-9]+ (pass|fail|skip)|Expected|Received' | head -80) ;;
mut0) python3 tmp388/mut.py "$PWD" 0/2 ;;
mut1) python3 tmp388/mut.py "$PWD" 1/2 ;;
e2e) git fetch -q --depth 1 origin main; cp -r apps/bff apps/bffmain; rm -rf apps/bffmain/src; git archive FETCH_HEAD apps/bff/src | tar -x --strip-components=2 -C apps/bffmain; (cd apps/bff && DATABASE_URL=$PG_TEST_URL bun src/migrate.ts 2>&1 | tail -2); timeout 300 bun tmp388/e2e.ts ;;
esac
