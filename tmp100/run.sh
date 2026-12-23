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
flaky) shift; . tmp100/flaky.sh; [ "$1" = blank ] && git apply tmp100/F.diff; [ "$2 $3" = '1 0' ] || python3 tmp100/slow.py $2 $3; for i in $(seq $4); do one "$1 cpu$2 latency$3 #$i"; done ;;
fmut) shift; . tmp100/flaky.sh; [ "$1" = blank ] && git apply --index tmp100/F.diff; shift; git -c user.name=t -c user.email=t@t commit -qm x; for m in "$@"; do git checkout -q HEAD -- apps scripts; python3 tmp100/fmut.py $m; one "$m"; done ;;
ffmt) git apply --index tmp100/F.diff; git add -A; bunx --no-install biome check scripts 2>&1 | grep -v '│' | tail -8; bun run typecheck 2>&1 | grep -E 'error|Tasks:'; grep -n typecheck package.json; bunx --no-install tsc -p scripts --noEmit | head ;;
pr4mut) git apply --index tmp100/PR4.diff; python3 tmp100/mut319.py ;;
pr4rec) git apply --index tmp100/PR4.diff; probe recover; probe ssrdown ;;
prmut2) ap PR2; python3 tmp100/mut.py B ;;
all4) ap PR T301 T303; git apply --3way --index tmp100/PR2.diff; git status --short | grep -E '^(U|A)A?U? '; checks; web; scripts/ci/bff-test-no-skip.sh 2>&1 | grep -E '^\(fail\)|bff: |error:|^ *[0-9]+ (pass|fail)' ;;
prrec) ap PR; probe recover ;;
prmut) ap PR; sed -i 's/target.begin/next.begin/g' tmp100/mut.py; python3 tmp100/mut.py A ;;
cbchk) ap PR T301; checks; web ;;
cbrec) ap PR T301; probe recover; probe ssrdown ;;
cbmut) ap PR T301; python3 tmp100/mut.py E ;;
prssr) ap PR; probe ssrdown ;;
only301) git apply --include='*/summaries.ts' tmp100/E.diff && git diff --stat; probe ssrdown ;;
mainssr) probe ssrdown ;;
mutcmain) python3 tmp100/mutc.py main ;;
mutcnew) ap C; python3 tmp100/mutc.py new ;;
ssrmain) probe ssr ;;
ssrnew) ap A E; probe ssr; for f in server-cache synced-rows; do echo "$f jsdom"; web src/entities/task/$f.test.ts --environment jsdom; done ;;
clearmain) python3 tmp100/mut.py D ;;
clearnew) ap A E; python3 tmp100/mut.py D ;;
mut) shift; m=$1; shift; ap "$@"; python3 tmp100/mut.py $m ;;
fmt) shift; ap "$@"; git -c user.name=t -c user.email=t@t commit -qm x; bunx --no-install biome check --write apps packages scripts 2>&1 | tail -4; git status --short | head; echo FMT-BEGIN; git diff | base64 -w 200; echo FMT-END ;;
checkE) ap A E; checks; web ;;
checkC) ap C; checks; (cd packages/shared && bun test src 2>&1 | grep -E "^\(fail|error| pass| fail"); web; scripts/ci/bff-test-no-skip.sh 2>&1 | grep -E "^\(fail\)|bff: |error:|^ *[0-9]+ (pass|fail)" | tail -30 ;;
textmain) ap C; git checkout HEAD -- apps/web/src/features/insights/{insight-text.ts,evidence-charts.tsx,diagnosis-list.tsx} packages apps/bff apps/web/src/shared; web src/features/insights ;;
testsold) ap A E; git checkout HEAD -- apps/web/src/entities/task/{server-cache,summaries,synced-rows}.ts; web src/entities/task/server-cache.test.ts ;;
testsA) ap A E; git apply -R --include='*/summaries.ts' tmp100/E.diff; web src/entities/task/server-cache.test.ts ;;
abmain) abandoned ;;
abnew) ap B; abandoned ;;
checkB) ap B; checks; scripts/ci/bff-test-no-skip.sh 2>&1 | grep -E "^\(fail\)|bff: |error:|^ *[0-9]+ (pass|fail)" | tail -30 ;;
chmain) (cd apps/web && bun run build > /tmp/b.log 2>&1) || tail /tmp/b.log; timeout 240 bun --no-install tmp100/chrome.ts ;;
chnew) ap A E; (cd apps/web && bun run build > /tmp/b.log 2>&1) || tail /tmp/b.log; timeout 240 bun --no-install tmp100/chrome.ts ;;
esac
exit 0
