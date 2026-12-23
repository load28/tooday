#!/usr/bin/env bash
set -uo pipefail
build() { (cd apps/web && bun run build > /tmp/build.log 2>&1) || { tail -40 /tmp/build.log; exit 1; }; rm -rf /tmp/web-$1; cp -r apps/web/.output /tmp/web-$1; }
start() {
  (cd ${BFF:-.}/apps/bff && NODE_ENV=development BFF_LOG_FORMAT=json DATABASE_URL=$PG_TEST_URL REDIS_URL=$REDIS_TEST_URL BFF_RATE_LIMIT_SIGNUP_IP=1000 BFF_ALLOWED_ORIGINS=http://$2:3000 exec bun src/index.ts > /tmp/bff.log 2>&1) &
  (cd /tmp/web-$1 && PORT=3000 BFF_PUBLIC_URL=http://$3:3002 BFF_INTERNAL_URL=http://localhost:3002 exec node server/index.mjs > /tmp/web.log 2>&1) &
  for i in $(seq 60); do curl -sf localhost:3002/ready >/dev/null && curl -s -o /dev/null localhost:3000/login && break; sleep 0.5; done
}
stop() { pkill -f src/index.ts; pkill -f server/index.mjs; sleep 1; }
round() { echo "=== $1 web=$2 api=$3"; start $1 $2 $3; timeout 170 bun tmp99/switch.ts http://$2:3000 http://$3:3002 ${ONLY:-} || echo FAILED
  echo "BFF가 받은 요청:"; grep '"message":"request"' /tmp/bff.log | jq -r '.method+" "+.path+" "+(.status|tostring)' | sort | uniq -c | sort -rn | head -40; stop; }
commit() { git -c user.name=t -c user.email=t@t commit -qam "$1"; }
checks() {
  bun run typecheck 2>&1 | grep -E "error|Tasks:"; bunx biome check apps packages scripts 2>&1 | tail -70; bun run lint:deps 2>&1 | grep -E "✘|error"
  (cd packages/shared && bun test src 2>&1 | tail -5) & (cd apps/web && bunx vitest run 2>&1 | grep -E "FAIL|Tests |AssertionError|Error:|❯ src" | head -60) & wait
  scripts/ci/bff-test-no-skip.sh 2>&1 | grep -E "^\(fail\)|bff: |error:| pass| tests" | tail -30
}
take() { git fetch -q --depth=1 origin $1 && git rm -rq apps/web/src && git checkout -q FETCH_HEAD -- apps packages && git log -1 --format=%H FETCH_HEAD; }
recover() { cp tmp99/recover298.test.ts apps/web/src/entities/task/tmp99.test.ts; (cd apps/web && bunx --no-install vitest run src/entities/task/tmp99.test.ts 2>&1 | grep -E 'Tests|FAIL|Error'); cat /tmp/recover.txt; }
case $1 in
mixfinal) take refs/pull/315/head; git apply --index tmp99/mixfinal.diff || exit 1; (cd apps/web && bunx --no-install tsc --noEmit -p . 2>&1 | head; bunx --no-install vitest run 2>&1 | grep -E 'Tests|FAIL|Error:' | head -30); cp tmp99/mixfinal.test.ts apps/web/src/entities/task/tmp99.test.ts; (cd apps/web && bunx --no-install vitest run src/entities/task/tmp99.test.ts 2>&1 | grep -E 'Tests|FAIL|Error'); cat /tmp/mix.txt ;;
first) take refs/heads/main; cp tmp99/first298.test.ts apps/web/src/entities/task/tmp99.test.ts; (cd apps/web && bunx --no-install vitest run src/entities/task/tmp99.test.ts 2>&1 | grep -E 'Tests|FAIL|Error' | head -20); cat /tmp/first.txt ;;
recovermain) take refs/heads/main; recover ;;
recovernew) take refs/pull/315/head; recover ;;
mutfinal) take refs/pull/315/head; python3 tmp99/mutfinal.py ;;
slowmain) take refs/heads/main; exec bash tmp99/run.sh slowreads ;;
slownew) take refs/pull/315/head; exec bash tmp99/run.sh slowreads ;;
src) cd apps/web; f=$(grep -lr "function getUrl" node_modules/@trpc/client/dist/ --include=*.mjs | head -1); echo $f; grep -n "function getUrl" -A28 $f; grep -n "contentTypeHeader" -B3 -A6 $f | head -60; grep -rn "function tap" -A22 node_modules/@trpc/server/dist/ --include=*.mjs | head -30; cd ../bff; grep -n "maxAge\|Access-Control-Max" node_modules/hono/dist/middleware/cors/index.js ;;
main) build main; round main localhost localhost; round main app.tooday.test api.tooday.test ;;
new) git apply --index tmp99/T296.diff && git apply --index tmp99/T297.diff || exit 1; build new; round new localhost localhost; round new app.tooday.test api.tooday.test ;;
skew) git worktree add -q /tmp/old HEAD; ln -s $PWD/node_modules /tmp/old/node_modules; for a in apps/bff packages/shared; do [ -d $a/node_modules ] && ln -s $PWD/$a/node_modules /tmp/old/$a/node_modules; done
  build oldweb; git apply --index tmp99/T296.diff && git apply --index tmp99/T297.diff || exit 1; build newweb
  echo "##### 새 웹 + 옛 BFF"; BFF=/tmp/old round newweb app.tooday.test api.tooday.test; echo "##### 옛 웹 + 새 BFF"; round oldweb app.tooday.test api.tooday.test ;;
check296) git apply --index tmp99/T296.diff || exit 1; checks; ;;
check297) git apply --index tmp99/T296.diff && git apply --index tmp99/T297.diff || exit 1; checks; for i in 1; do bun test ./scripts/signed-in-screens.test.ts 2>&1 | grep -vE '^    at ' | tail -45; done ;;
main299a) python3 tmp99/mut299.py main 0 3 ;;
main299b) python3 tmp99/mut299.py main 1 3 ;;
main299c) python3 tmp99/mut299.py main 2 3 ;;
reads) cp tmp99/reads.ts apps/web/tmp-reads.ts; [ "${2:-}" ] && git apply $2
  (cd apps/bff && NODE_ENV=development BFF_LOG_FORMAT=json DATABASE_URL=$PG_TEST_URL REDIS_URL=$REDIS_TEST_URL exec bun src/index.ts > /tmp/bff.log 2>&1) &
  for i in $(seq 60); do curl -sf localhost:3002/ready >/dev/null && break; sleep 0.5; done
  (cd apps/web && timeout 200 bun tmp-reads.ts 2>&1 | tail -40); grep -c '"path":"/trpc/task.insights"' /tmp/bff.log; grep '"message":"request"' /tmp/bff.log | jq -r 'select(.path|test("insights|projects"))|.durationMs' | awk '{s+=$1;n++} END {print "BFF가 집계에 쓴 시간", s, "ms", n, "번"}'; grep '"level":"error"' /tmp/bff.log | head -3 ;;
mut296) git apply --index tmp99/T296.diff && python3 tmp99/mut.py 296 ;;
mut297) git apply --index tmp99/T296.diff && git apply --index tmp99/T297.diff && python3 tmp99/mut.py 297 ;;
again) git apply --index tmp99/T296.diff && git apply --index tmp99/T297.diff || exit 1; build new; for i in 1 2; do round new localhost localhost; done ;;
slow) git apply --index tmp99/T296.diff && git apply --index tmp99/T297.diff || exit 1
  sed -i "s/stdout: 'ignore', stderr: 'inherit' });$/stdout: 'inherit', stderr: 'inherit' });/; s/BFF_PORT: String/BFF_LOG_FORMAT: 'json', BFF_PORT: String/" scripts/signed-in-screens.test.ts
  sed -i "s/^    evaluate,$/    evaluate: async (e: string) => { const n = e.slice(0, 70).replaceAll('\\\\n', ' '); console.log('EVAL>', new Date().toISOString(), n); const r = await evaluate(e); console.log('EVAL<', new Date().toISOString()); return r; },/" scripts/chrome.ts
  bun test ./scripts/signed-in-screens.test.ts > /tmp/slow.log 2>&1; grep -E "^\(" /tmp/slow.log | cut -c1-250
  echo ======; awk '/^\(pass\).*서버는 쿠키를.*projects/{p=1} p' /tmp/slow.log | grep -E "^\(|EVAL|\"request\"|error|warn" | sed -E 's/"instance":"[^"]*",//; s/"requestId":"[^"]*",//' | cut -c1-230 | head -90 ;;
draftmain) export ONLY=쓰다가_로그아웃만_저장,쓰다가_로그아웃만_가만히,쓰다가_계정바뀜_가만히; build main; round main app.tooday.test api.tooday.test ;;
draftnew) export ONLY=쓰다가_로그아웃만_저장,쓰다가_로그아웃만_가만히,쓰다가_계정바뀜_가만히; git apply --index tmp99/T296.diff && git apply --index tmp99/T297.diff || exit 1; build new; round new app.tooday.test api.tooday.test ;;
mix) git apply --index tmp99/mix.diff || exit 1; (cd apps/web && bunx vitest run src/entities/task src/app src/router.test.ts 2>&1 | grep -E 'Tests|FAIL|Error:' | head -30; bunx tsc --noEmit -p . 2>&1 | head -10); cat /tmp/mix.txt ;;
race298) cp tmp99/race298.test.ts apps/web/src/entities/task/tmp99.test.ts; (cd apps/web && bunx vitest run src/entities/task/tmp99.test.ts 2>&1 | grep -E 'Tests|FAIL|Error'); cat /tmp/race.txt ;;
slowreads) [ "${2:-}" ] && git apply $2; cp tmp99/slowreads.ts apps/web/tmp-reads.ts
  sed -i "s/    projects: protectedProcedure.query(async ({ ctx }): Promise<ProjectListResponse> => {/&\n      await Bun.sleep(Number(process.env.SLOW));/; s/query(async ({ ctx, input }): Promise<TaskInsightsResponse> => {/&\n      await Bun.sleep(Number(process.env.SLOW));/" apps/bff/src/modules/task/router.ts; git diff --stat apps/bff
  for SLOW in 300 1000; do export SLOW; (cd apps/bff && NODE_ENV=development BFF_LOG_FORMAT=json DATABASE_URL=$PG_TEST_URL REDIS_URL=$REDIS_TEST_URL exec bun src/index.ts > /tmp/bff.log 2>&1) & p=$!
  for i in $(seq 60); do curl -sf localhost:3002/ready >/dev/null && break; sleep 0.5; done
  (cd apps/web && timeout 150 bun tmp-reads.ts 2>&1 | tail -8); kill $p; sleep 2; done ;;
mut298a) git apply --index tmp99/T298.diff && python3 tmp99/mut298.py 0 3 ;;
mut298b) git apply --index tmp99/T298.diff && python3 tmp99/mut298.py 1 3 ;;
mut298c) git apply --index tmp99/T298.diff && python3 tmp99/mut298.py 2 3 ;;
finalchrome) git apply --index tmp99/T296.diff && git apply --index tmp99/T297.diff || exit 1; for i in 1 2; do redis-cli -h localhost flushall 2>/dev/null; bun test ./scripts/signed-in-screens.test.ts 2>&1 | grep -E "^\\((pass|fail)| pass$| fail$"; sleep 1; done ;;
finalcheck) git apply --index tmp99/T296.diff && git apply --index tmp99/T297.diff || exit 1; checks ;;
bfcache) git apply --index tmp99/T296.diff && git apply --index tmp99/T297.diff || exit 1
  for flag in "" "'--disable-features=BackForwardCache',"; do [ "$flag" ] && sed -i "s/      '--no-sandbox',/      '--no-sandbox',\n      $flag/" scripts/chrome.ts; git diff --stat; echo "=== flag=$flag"; bun test ./scripts/signed-in-screens.test.ts 2>&1 | grep -E "모든 기기에서 로그아웃|다른 탭이| pass| fail"; done ;;
check299) git apply --index tmp99/T299.diff || exit 1; checks ;;
new299) git apply --index tmp99/T299.diff || exit 1; git -c user.name=t -c user.email=t@t commit -qm x; python3 tmp99/mut299.py new 0 1 ;;
check298) git apply --index tmp99/T298.diff || exit 1; checks ;;
esac
exit 0
