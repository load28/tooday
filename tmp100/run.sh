#!/usr/bin/env bash
set -uo pipefail
ap() { for d in "$@"; do git apply --index tmp100/$d.diff || exit 1; done; }
web() { (cd apps/web && bunx --no-install vitest run "$@" 2>&1 | grep -E 'Tests|FAIL|Error:|❯ src' | sort | uniq | head -60); }
probe() { rm -f /tmp/out.txt; cp tmp100/$1.test.ts apps/web/src/entities/task/tmp100.test.ts; web src/entities/task/tmp100.test.ts; rm apps/web/src/entities/task/tmp100.test.ts; cat /tmp/out.txt; }
checks() { bun run typecheck 2>&1 | grep -E "error|Tasks:"; bunx --no-install biome check apps packages scripts 2>&1 | tail -60; bun run lint:deps 2>&1 | grep -E "✘|error"; }
bff() { (cd apps/bff && NODE_ENV=development BFF_LOG_FORMAT=json DATABASE_URL=$PG_TEST_URL REDIS_URL=$REDIS_TEST_URL BFF_RATE_LIMIT_SIGNUP_IP=1000 BFF_ALLOWED_ORIGINS=http://localhost:3000 exec bun src/index.ts > /tmp/bff.log 2>&1) & p=$!; for i in $(seq 60); do curl -sf localhost:3002/ready >/dev/null && break; sleep 0.5; done; }
abandoned() {
  python3 - <<'P'
import re
p='apps/bff/src/modules/task/router.ts'; s=open(p).read()
n=0
def f(m):
    global n; n+=1
    return m.group(0)+"\n      console.log(JSON.stringify({ message: 'tmp_read' }));\n      await Bun.sleep(Number(process.env.SLOW));"
s=re.sub(r'\.query\(async \(\{[^}]*\}\)[^{]*=> \{',f,s); open(p,'w').write(s); print('늦춘 조회',n)
P
  for SLOW in 300 1000; do export SLOW; bff; timeout 170 bun --no-install tmp100/abandoned.ts; kill $p; sleep 1; done
}
case $1 in
recmain) probe recover ;;
recnew) ap A; probe recover ;;
checkA) ap A; checks; web ;;
checkAE) ap AE; checks; web ;;
testsold) ap AE; git checkout HEAD -- apps/web/src/entities/task/{server-cache,summaries,synced-rows}.ts; web src/entities/task/server-cache.test.ts ;;
testsA) ap AE; cp apps/web/src/entities/task/server-cache.test.ts /tmp/t.ts; git reset -q --hard HEAD; ap A; cp /tmp/t.ts apps/web/src/entities/task/server-cache.test.ts; web src/entities/task/server-cache.test.ts ;;
abmain) abandoned ;;
abnew) ap B; abandoned ;;
checkB) ap B; checks; scripts/ci/bff-test-no-skip.sh 2>&1 | grep -E "^\(fail\)|bff: |error:| pass| tests" | tail -30 ;;
esac
exit 0
