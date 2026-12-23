#!/usr/bin/env bash
set -uo pipefail
echo "== typecheck"; bun run typecheck > /tmp/t.log 2>&1; echo "exit $?"; tail -5 /tmp/t.log
mv tmp97 /tmp/tmp97; mv .github/workflows/tmp97.yml /tmp/
echo "== biome"; bunx biome check . 2>&1 | tail -60
echo "== deps"; bun run lint:deps 2>&1 | tail -5
echo "== bff"; bash scripts/ci/bff-test-no-skip.sh > /tmp/b.log 2>&1; echo "exit $?"; grep -E "^\(fail\)|^bff:" /tmp/b.log
T="src/user-read-turns.test.ts src/platform/user-turns.test.ts src/platform/db/user-write-turns.test.ts src/platform/config.test.ts"
echo "== repeat"; for i in 1 2 3 4 5 6 7 8 9 10; do (cd apps/bff; bun test $T 2>&1 | grep -E "^ *[0-9]+ (pass|fail)|^\(fail\)" | tr '\n' ' '); echo; done
echo "== new tests on main code"
git fetch -q --depth=1 origin main; rm -rf /tmp/new; cp -r apps/bff/src /tmp/new
git archive FETCH_HEAD apps/bff/src | (rm -rf apps/bff/src; tar x)
(cd apps/bff; bun test src/platform/db/user-write-turns.test.ts 2>&1 | grep -E "^\((pass|fail)\)" | sed 's/ \[.*//' | sort > /tmp/names-old)
cp /tmp/new/user-read-turns.test.ts apps/bff/src/; cp /tmp/new/platform/config.test.ts apps/bff/src/platform/
(cd apps/bff; bun test src/user-read-turns.test.ts src/platform/config.test.ts 2>&1 | grep -E "^\(fail\)|^ *[0-9]+ (pass|fail)")
rm -rf apps/bff/src; cp -r /tmp/new apps/bff/src
(cd apps/bff; bun test src/platform/db/user-write-turns.test.ts src/platform/user-turns.test.ts 2>&1 | grep -E "^\((pass|fail)\)" | sed 's/ \[.*//;s/createUserTurns/createUserWriteTurns/' | sort > /tmp/names-new)
echo "== T284 names diff"; wc -l /tmp/names-old /tmp/names-new; diff /tmp/names-old /tmp/names-new
echo "== mutations"; PYTHONPATH=/tmp/tmp97 python3 /tmp/tmp97/mutations.py
