#!/usr/bin/env bash
set -o pipefail
export PATH=$PWD/node_modules/.bin:$PATH
case $1 in
check) biome check . 2>&1 | tail -30 | sed 's/^/M|/'; bun run typecheck 2>&1 | grep -E 'error|Tasks:' | sed 's/^/M|/'; bun run lint:deps 2>&1 | grep -v '^ *$' | tail -4 | sed 's/^/M|/';;
test) scripts/ci/bff-test-no-skip.sh 2>&1 | grep -E '^bff:|\(fail\)|^Ran|error:' | sed 's/^/M|/';;
compare) sed "s#/platform/sync-message'#/platform/main-message'#" tmp400/main-broker.ts.txt > apps/bff/src/platform/main-broker.ts; cp tmp400/main-message.ts.txt apps/bff/src/platform/main-message.ts; cp tmp400/compare.test.ts.txt apps/bff/src/platform/tmp-compare.test.ts; cd apps/bff; bun test src/platform/tmp-compare.test.ts 2>&1 | grep -E 'M\||rror|pass|fail' | sed 's/^/M|/';;
mut) python3 tmp400/mut.py $2 $3;;
esac
exit 0
