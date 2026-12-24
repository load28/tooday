#!/usr/bin/env bash
set -uo pipefail
ap() { for d in ${1//+/ }; do [ $d = main ] || git apply --index tmp112/$d.diff || exit 1; done; }
NEW='app auth-signup auth-session auth-refresh account-protection account-audit task request-input task-sync task-insights'
names() { sed -E 's/\x1b\[[0-9;]*m//g; s/ \[[0-9.]+ms\]//' $1 | grep -aE '^\((pass|fail|skip)\)' | sed -E 's/ > /\n/g' | grep -vE '^\((pass|fail|skip)\)' ; }
leaf() { sed -E 's/\x1b\[[0-9;]*m//g; s/ \[[0-9.]+ms\]//' $1 | grep -aE '^\((pass|fail|skip)\)' | sed -E 's/^(\((pass|fail|skip)\)).* > /\1 /' | sort; }
case $1 in
press) m=$2; shift 2; cat /opt/google/chrome/* >/dev/null 2>&1; for l in "$@"; do git reset -q --hard; ap $l; (cd apps/web; rm -rf .output; NODE_ENV=production bun run build > /tmp/b 2>&1 || tail -20 /tmp/b); rm -rf /tmp/out-$l; cp -r apps/web/.output /tmp/out-$l; done; git reset -q --hard; (cd apps/bff; DATABASE_URL=$PG_TEST_URL bun src/migrate.ts > /tmp/mg 2>&1 || tail /tmp/mg); timeout 400 bun tmp112/press.ts $m "$@" ;;
ldx) ap $2; sed -i 's/^  const brokenRules = \[/  console.log(exitCode, output.slice(0, 1500));\n&/' scripts/lint-deps.test.ts; bun test ./scripts/lint-deps.test.ts 2>&1 | grep -vE '^\((pass|fail)\)' | head -90 ;;
splitb) cp apps/bff/src/app.test.ts /tmp/old.ts; python3 tmp112/split.py; bunx --no-install biome check --write apps/bff/src 2>&1 | tail -30; (cd apps/bff; bunx --no-install tsc --noEmit 2>&1 | head -30); python3 tmp112/cmp.py; git add -A apps; echo "@@B64"; git diff --cached | xz -9 | base64 -w 200; echo "@@END" ;;
splitn) cp apps/bff/src/app.test.ts /tmp/old.ts; cd apps/bff; timeout 200 bun test src/app.test.ts > /tmp/o 2>&1; tail -5 /tmp/o; cd ../..; python3 tmp112/split.py; cd apps/bff; for f in $NEW; do timeout 100 bun test src/$f.test.ts > /tmp/n-$f 2>&1; echo "## $f $(grep -aE '^ *[0-9]+ (pass|fail|skip)|^Ran|expect\(\) calls' /tmp/n-$f | tr '\n' ' ')"; done; cat /tmp/n-* > /tmp/n; leaf /tmp/o > /tmp/o1; leaf /tmp/n > /tmp/n1; diff /tmp/o1 /tmp/n1 && echo "## 이름 같음 $(wc -l < /tmp/o1)" ;;
ld) ap $2; bun run lint:deps > /tmp/l 2>&1; echo "lint:deps $?"; tail -5 /tmp/l; time bun test ./scripts/lint-deps.test.ts 2>&1 | grep -vE '^\(pass\)' | head -80 ;;
split) cp apps/bff/src/app.test.ts /tmp/old.ts; cd apps/bff; bun test src/app.test.ts > /tmp/o 2>&1; bun test src > /tmp/oall 2>&1; cd ../..
 python3 tmp112/split.py; bunx --no-install biome check --write apps/bff/src 2>&1 | tail -30; bunx --no-install biome check --diagnostic-level=error apps/bff/src 2>&1 | tail -30; (cd apps/bff; bunx --no-install tsc --noEmit 2>&1 | head -30); bun run lint:deps 2>&1 | grep -E '✘|error'
 python3 tmp112/cmp.py; wc -l $(for f in $NEW; do echo apps/bff/src/$f.test.ts; done) apps/bff/src/{app,task}.fixture.ts
 cd apps/bff; F=$(for f in $NEW; do echo src/$f.test.ts; done); bun test $F > /tmp/n 2>&1; grep -aE '^ *[0-9]+ (pass|fail|skip)|expect\(\) calls|^Ran' /tmp/o /tmp/n; leaf /tmp/o > /tmp/o1; leaf /tmp/n > /tmp/n1; diff /tmp/o1 /tmp/n1 && echo "## 이름 같음 $(wc -l < /tmp/o1)"
 bun test src > /tmp/nall 2>&1; grep -aE '^ *[0-9]+ (pass|fail|skip)|expect\(\) calls|^Ran' /tmp/oall /tmp/nall
 for f in $F; do echo "## $f $(bun test $f 2>&1 | grep -aE '^ *[0-9]+ (pass|fail|skip)|^Ran' | tr '\n' ' ')"; done
 cd ../..; git add -A apps; echo "@@B64"; git diff --cached | xz -9 | base64 -w 200; echo "@@END" ;;
bundle) ap ${2:-main}; (cd apps/web; NODE_ENV=production bunx --no-install vite build --sourcemap > /tmp/b 2>&1 || tail -30 /tmp/b); node tmp112/bundle.mjs ${3:-1} ;;
chk) ap $2; bun run typecheck 2>&1 | grep -E "error|Tasks:"; bunx --no-install biome check --diagnostic-level=error apps packages scripts 2>&1 | tail -60; bun run lint:deps 2>&1 | grep -E "✘|error" ;;
bff) ap $2; shift 2; (cd apps/bff && NO_COLOR=1 timeout 400 bun test "$@" 2>&1 | grep -aE '^\(fail\)|error:|^ *[0-9]+ (pass|fail)|Expected|Received' | head -80) ;;
web) ap $2; shift 2; (cd apps/web && timeout 400 bunx --no-install vitest run "$@" 2>&1 | grep -E 'Tests|FAIL|Error:|❯ src' | sort | uniq | head -60) ;;
mut) ap $2; timeout 780 python3 tmp112/mut.py ${4:-$2} ${3:-0/1} ;;
build) for l in main $2; do git checkout -q -- apps; git reset -q --hard HEAD; ap $l; (cd apps/web; rm -rf .output; NODE_ENV=production bun run build > /tmp/b 2>&1 || tail -20 /tmp/b; echo "## [$l] 서버 헤더 이름이 든 브라우저 파일: $(grep -rl x-amzn-trace-id .output/public | wc -l), 갱신 오류가 든 파일: $(grep -rl 'refresh unavailable' .output/public --include=*.js | wc -l), js $(cat $(find .output/public -name '*.js') | wc -c)바이트, 파일 $(find .output/public -name '*.js' | wc -l)"); done ;;
msg) ap $2; cp tmp112/msg.test.ts apps/bff/src/tmp112.test.ts; (cd apps/bff; bun test src/tmp112.test.ts 2>&1 | grep -E "##|error|pass|fail") ;;
src) cd $(readlink -f apps/bff/node_modules/$2); shift 2; bash -c "$*" ;;
size) ap ${2:-main}; bash tmp112/size.sh ;;
cat) cat ${2//,/ } ;;
herd) ap $2; cp tmp112/herd.ts apps/bff/src/tmp112-herd.ts; ulimit -n 65000; cd apps/bff; for n in ${3//,/ }; do for w in ${4//,/ }; do LABEL="$2 나눔${w}ms" SPREAD=$w KILL_AFTER=${5:-0} N=$n BUN_CONFIG_MAX_HTTP_REQUESTS=20000 timeout 150 bun src/tmp112-herd.ts 2>&1 | tail -20; done; done ;;
zip) cat /opt/google/chrome/* >/dev/null 2>&1; for l in main T346; do git reset -q --hard; ap $l; t=$(date +%s%N); (cd apps/web; rm -rf .output; NODE_ENV=production NITRO_PRESET=node-server bun run build > /tmp/b 2>&1 || tail -20 /tmp/b); echo "## [$l] 빌드 $(( ($(date +%s%N)-t)/1000000 ))ms, public $(du -sb apps/web/.output/public | cut -f1)바이트, 파일 $(find apps/web/.output/public -type f | wc -l), gz $(find apps/web/.output/public -name '*.gz' | wc -l) br $(find apps/web/.output/public -name '*.br' | wc -l), woff2 압축본 $(find apps/web/.output/public -name '*.woff2.*' | wc -l)"; rm -rf /tmp/out-$l; cp -r apps/web/.output /tmp/out-$l; done; timeout 600 bun tmp112/zip.ts ;;
img) for l in $2; do ap $l; docker build -q -f apps/bff/Dockerfile -t tooday-bff . & docker build -q -f apps/web/Dockerfile -t tooday-web . & wait; docker images | grep tooday; psql "$PG_TEST_URL" -qc 'create database imgcheck'; DATABASE_URL="${PG_TEST_URL%/*}/imgcheck" REDIS_URL=$REDIS_TEST_URL bun scripts/ci/check-production-images.ts tooday-bff tooday-web; done ;;
dep) timeout 700 python3 tmp112/dep.py ;;
esac
exit 0
