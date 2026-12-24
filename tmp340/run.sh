#!/usr/bin/env bash
set -uo pipefail
R=/home/runner/work/tooday/tooday
sum() { grep -E 'Tests |Test Files|FAIL|AssertionError' | sed -E 's/\x1b\[[0-9;]*m//g' | sort | uniq -c | head -${1:-30}; }
case $1 in
rec)
  git fetch -q --depth=1 origin c75855db7a92316d2edcbb32cbc803d132b2cc34
  rm apps/web/vitest.setup.ts; git checkout -q c75855db7a92316d2edcbb32cbc803d132b2cc34 -- apps/web
  cp tmp340/rec.setup.ts tmp340/vitest.extra.ts apps/web/; cd apps/web
  for v in real 0 0.9999 0.0003 0.00034 0.00003 0.000034; do
    echo "## == RV=$v"; rm -f /tmp/rec
    if [ $v = real ]; then unset RV; else export RV=$v; fi
    REC=/tmp/rec EXTRA=$R/apps/web/rec.setup.ts NO_COLOR=1 bunx --no-install vitest run --config vitest.extra.ts 2>&1 | sum
    python3 $R/tmp340/count.py /tmp/rec $([ $v = real ] && echo list)
  done ;;
new)
  (cd apps/web; NO_COLOR=1 bunx --no-install vitest run 2>&1 | sum
  cp $R/tmp340/check.setup.ts $R/tmp340/vitest.extra.ts .; REC=/tmp/chk EXTRA=$R/apps/web/check.setup.ts NO_COLOR=1 bunx --no-install vitest run --config vitest.extra.ts 2>&1 | sum; python3 $R/tmp340/count.py /tmp/chk; rm check.setup.ts vitest.extra.ts
  cp $R/tmp340/restore.test.ts src/app/tmp340.test.ts; NO_COLOR=1 bunx --no-install vitest run src/app/tmp340.test.ts 2>&1 | tail -30; rm src/app/tmp340.test.ts)
  bun run typecheck 2>&1 | grep -E "error|Tasks:"
  bunx --no-install biome check apps packages scripts turbo.json 2>&1 | tail -20
  bun run lint:deps 2>&1 | grep -E "✘|error|✔"
  bunx --no-install turbo run test typecheck --filter=@tooday/web --dry=json > /tmp/dry.json
  python3 - <<'P'
import json
for t in json.load(open('/tmp/dry.json'))['tasks']: print('##',t['taskId'],[f for f in t['inputs'] if not f.startswith('src/')])
P
  ;;
build)
  cd apps/web; export NODE_ENV=production
  bun run build 2>&1 | tail -2; mv .output /tmp/with
  bun run build 2>&1 | tail -2; mv .output /tmp/with2
  printf "Math.random = () => 0.5;\nObject.assign(globalThis, { marker: 'T340SETUPMARK' });\n" > vitest.setup.ts
  bun run build 2>&1 | tail -2; mv .output /tmp/mark
  grep -rl T340SETUPMARK /tmp/mark | wc -l | sed 's/^/## files with marker /'
  grep -rlE 'Math\.random *=[^=]' /tmp/with | wc -l | sed 's/^/## files assigning Math.random /'
  git show c75855db7a92316d2edcbb32cbc803d132b2cc34:apps/web/vite.config.ts > vite.config.ts 2>/dev/null || { git fetch -q --depth=1 origin c75855db7a92316d2edcbb32cbc803d132b2cc34; git show c75855db7a92316d2edcbb32cbc803d132b2cc34:apps/web/vite.config.ts > vite.config.ts; }
  rm vitest.setup.ts; bun run build 2>&1 | tail -2; mv .output /tmp/main
  find /tmp/with -type f | wc -l
  echo "## same tree twice"; diff -rq /tmp/with /tmp/with2 | head
  echo "## with vs main"; diff -rq /tmp/with /tmp/main | head ;;
turbo)
  bunx --no-install biome check . 2>&1 | tail -4
  h() { bunx --no-install turbo run test typecheck --filter=@tooday/web --dry=json | python3 -c "import json,sys;print('##',sys.argv[1],{t['taskId']:t['hash'][:8] for t in json.load(sys.stdin)['tasks'] if '/web#' in t['taskId'] and 'build' not in t['taskId']})" "$1"; }
  h "new turbo.json"; sed -i 's/0.5/0.25/' apps/web/vitest.setup.ts; h "new turbo.json, setup changed"
  git checkout -q apps/web/vitest.setup.ts; git fetch -q --depth=1 origin c75855db7a92316d2edcbb32cbc803d132b2cc34; git checkout -q c75855db7a92316d2edcbb32cbc803d132b2cc34 -- turbo.json
  h "main turbo.json"; sed -i 's/0.5/0.25/' apps/web/vitest.setup.ts; h "main turbo.json, setup changed" ;;
lib)
  cp tmp340/lib.test.ts apps/web/src/app/tmp340.test.ts; cd apps/web
  try() { echo "## ===== $1"; [ -z "$2" ] || printf "%b\n" "$2" > vitest.setup.ts; NO_COLOR=1 bunx --no-install vitest run src/app/tmp340.test.ts 2>&1 | grep -E "##|Error|passed|failed"; }
  try "constant 0.5" "Math.random = () => 0.5;"
  try "0.5 + n * 2^-30" "let drawn = 0;\nMath.random = () => 0.5 + drawn++ * 2 ** -30;"
  try "real" "export {};"
  printf "let drawn = 0;\nMath.random = () => 0.5 + drawn++ * 2 ** -30;\n" > vitest.setup.ts; rm src/app/tmp340.test.ts
  NO_COLOR=1 bunx --no-install vitest run 2>&1 | sum
  grep -n "hash\|equal" $(readlink -f $(readlink -f node_modules/@tanstack/react-db)/../db/../db-ivm)/src/indexes.ts | head -60 ;;
src)
  cd apps/web
  I=$(readlink -f $(readlink -f node_modules/@tanstack/react-db)/../db/../db-ivm); grep '"version"' $I/package.json; cat $I/src/hashing/murmur.ts $I/src/hashing/hash.ts; grep -rn "hash(" $I/src --include=*.ts | grep -v "^$I/src/hashing" | sed "s#$I/##" | head -40
  O=$(readlink -f $(readlink -f node_modules/@tanstack/react-router)/../router-core); H=$(readlink -f $O/../history); grep '"version"' $O/package.json $H/package.json
  grep -n -B3 -A6 "Math.random" $H/src/index.ts $O/src/router.ts; grep -rn "tempLocationKey\|__TSR_key\|createRandomKey" $O/src $H/src $O/../react-router/src | sed "s#.*/@tanstack/##" | grep -v test ;;
mut) timeout 800 python3 tmp340/mut.py $2 $3 ;;
esac
exit 0
