#!/usr/bin/env bash
set -uo pipefail
export PATH=$PWD/node_modules/.bin:$PWD/apps/web/node_modules/.bin:$PWD/apps/bff/node_modules/.bin:$PATH
ap() { for d in ${1//+/ }; do [ $d = main ] || git apply --index tmp120/$d.diff || exit 1; done; }
case $1 in
fmt) ap $2; biome check --write --diagnostic-level=error apps packages scripts 2>&1 | tail -40; bun run typecheck 2>&1 | grep -E "error|Tasks:"; bun run lint:deps 2>&1 | grep -E "✘|error"; git diff ;;
bff) ap $2; shift 2; (cd apps/bff && NO_COLOR=1 timeout 700 bun test "$@" 2>&1 | grep -aE '^\(fail\)|error:|^ *[0-9]+ (pass|fail)|Expected|Received' | head -80) ;;
all) ap $2; biome check --write --diagnostic-level=error apps packages scripts >/dev/null 2>&1; echo "#FMT"; git diff; echo "#END"; bun run typecheck 2>&1 | grep -E 'error|Tasks:'; bun run lint:deps 2>&1 | grep -E '✘|error'; biome check apps packages scripts 2>&1 | tail -30 ;;
web) ap $2; shift 2; (cd apps/web && timeout 500 vitest run "$@" 2>&1 | grep -E 'Tests|FAIL|Error:|❯ src' | sort | uniq | head -60) ;;
mut) [ ! -f tmp120/$2.diff ] || ap $2; timeout 1000 python3 tmp120/mut.py $2 ${3:-0/1} ;;
board) shift; export SIZES=$1; shift; for v in "$@"; do git reset -q --hard; [ $v = main ] || python3 tmp120/v.py $v || exit 1; (cd apps/web && NODE_ENV=production bun run build > /tmp/b 2>&1 || tail -20 /tmp/b); VARIANT=$v timeout 240 bun test ./tmp120/board.test.ts 2>&1 | grep -E 'BENCH|rror|fail' | head -40; done ;;
sse) shift; mode=$1; limit=$2; v=$3; export TABS=${4:-1}; [ $v = main ] || python3 tmp120/v.py $v || exit 1; (cd apps/web && NODE_ENV=production bun run build > /tmp/b 2>&1 || tail -20 /tmp/b); MODE=$mode LIMIT=$limit VARIANT=$v timeout 1000 bun test ./tmp120/sse.test.ts 2>&1 | grep -E 'SSE|rror|fail' | head -40 ;;
size) for v in ${@:2}; do git reset -q --hard; git clean -fdq apps/web/src; [ $v = main ] || python3 tmp120/v.py $v || exit 1; (cd apps/web && NODE_ENV=production bun run build > /tmp/b 2>&1 || tail -20 /tmp/b); ls -S apps/web/.output/public/assets/*.js | head -4 | while read f; do echo "SIZE $v $(basename $f) $(wc -c < $f) br=$([ -f $f.br ] && wc -c < $f.br)"; done; echo "SIZE $v all=$(cat apps/web/.output/public/assets/*.js | wc -c) br=$(cat apps/web/.output/public/assets/*.js.br | wc -c)"; done ;;
screens) ap $2; bun test ./scripts/chrome.test.ts ./scripts/signed-in-screens.test.ts 2>&1 | grep -E 'pass|fail|rror|xpected|eceived' | tail -40 ;;
html) for v in main T385; do git reset -q --hard; git clean -fdq apps; python3 tmp120/v.py $v || exit 1; cp tmp120/html.test.tsx apps/web/src/features/auth/zz.test.tsx; (cd apps/web && vitest run src/features/auth/zz.test.tsx 2>&1 | tee /tmp/z | grep '^HTML' > /tmp/$v.html; grep -E 'Tests|Error' /tmp/z); wc -l /tmp/$v.html; done; diff /tmp/main.html /tmp/T385.html && echo 같음 ;;
prop) for v in ${@:2}; do git reset -q --hard; python3 tmp120/v.py $v || exit 1; (cd apps/web && NODE_ENV=production bun run build > /tmp/b 2>&1 || tail -20 /tmp/b); SIZES=1 VARIANT=$v timeout 240 bun test ./tmp120/prop.test.ts 2>&1 | grep -E 'PROP|rror|fail' | head -60; done ;;
http) for v in ${@:2}; do git reset -q --hard; [ $v = main ] || python3 tmp120/v.py $v || exit 1; (cd apps/web && NODE_ENV=production bun run build > /tmp/b 2>&1 || tail -20 /tmp/b); VARIANT=$v timeout 120 bun test ./tmp120/http.test.ts 2>&1 | grep -E 'HTTP|rror|fail' | head -30; done ;;
hold) for v in ${@:2}; do git reset -q --hard; python3 tmp120/v.py $v || exit 1; (cd apps/web && NODE_ENV=production bun run build > /tmp/b 2>&1 || tail -20 /tmp/b); VARIANT=$v timeout 240 bun test ./tmp120/hold.test.ts 2>&1 | grep -E 'HOLD|rror|fail' | head -60; done ;;
esac
exit 0
