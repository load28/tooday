#!/usr/bin/env bash
set -uo pipefail
sum() { sed -E 's/\x1b\[[0-9;]*m//g' | grep -E 'Tests  |Test Files  |FAIL|AssertionError|Unhandled|Duration' | sort | uniq -c | head -${1:-25}; }
export NO_COLOR=1
case $1 in
mut) timeout 1500 python3 -I tmp353/mut.py $2 $3 $4 ;;
probe)
  cd apps/web
  P=$(readlink -f node_modules/@tanstack/react-db); DB=$(readlink -f $P/../db); IVM=$(readlink -f $DB/../db-ivm)
  echo "## distinct"; sed -n 25,110p $IVM/src/operators/distinct.ts
  echo "## hash in db"; grep -rnE "\bhash\(|Math\.random|randomHash" $DB/src $IVM/src $(readlink -f node_modules/@tanstack/query-db-collection)/src | grep -vE "hashing/" | sed -E 's#.*/@tanstack/##' | head -40
  H=$(readlink -f $(readlink -f $(readlink -f node_modules/@tanstack/react-router)/../history)); echo "## history"; sed -n 270,350p $H/src/index.ts; sed -n 700,780p $H/src/index.ts
  O=$(readlink -f $(readlink -f node_modules/@tanstack/react-router)/../router-core); sed -n 1505,1540p $O/src/router.ts; sed -n 2275,2310p $O/src/router.ts; sed -n 40,60p $O/src/scroll-restoration.ts
  echo "## tempKey users in react-router"; grep -rln "__TSR_key\|state\.key" node_modules/@tanstack/react-router/dist/esm node_modules/@tanstack/react-router-ssr-query/dist/esm | head
  echo "## vitest rpc ids"; grep -rnE "Math\.random" $(readlink -f node_modules/vitest)/dist --include=*.js | cut -c1-220 | sed -E 's#.*/vitest/##' | head -20
  echo "## react"; grep -nE "Math\.random" $(readlink -f node_modules/react-dom)/cjs/react-dom-client.development.js $(readlink -f node_modules/react)/cjs/react.development.js | sed -E 's#.*/cjs/##' ;;
wire)
  cd apps/web; V=node_modules/.bin/vitest
  cp ../../tmp353/check.setup.ts check.setup.ts
  sed -i "s#setupFiles: \['./vitest.setup.ts'\]#setupFiles: ['./vitest.setup.ts', './check.setup.ts']#" vite.config.ts
  try() { echo "## == $*"; rm -f /tmp/seen; $V run "$@" 2>&1 | sum 12; sort /tmp/seen | uniq -c | head -5; }
  try; try --shard=2/3; try --sequence.shuffle --sequence.seed=353; try --pool=threads; try --no-isolate; try src/app/trpc.test.ts src/app/session-cookies.test.ts
  (cd ../..; echo "## == from root"; rm -f /tmp/seen; apps/web/node_modules/.bin/vitest run --root apps/web src/app 2>&1 | sum 12; sort /tmp/seen | uniq -c | head -5) ;;
types)
  t() { echo "## $1"; (cd apps/web; node_modules/.bin/tsc --noEmit 2>&1 || ../../node_modules/.bin/tsc --noEmit 2>&1) | head -4; git checkout -q apps/web turbo.json; }
  t clean
  echo "Math.random = () => 'half';" > apps/web/vitest.setup.ts; t "setup type error"
  sed -i "s#setupFiles: \[.*\] }#setupFiles: 5 }#" apps/web/vite.config.ts; t "config type error"
  T=node_modules/.bin/turbo
  h() { $T run test typecheck --dry=json 2>/dev/null | python3 -I -c "
import json,sys
print('##',sys.argv[1]);
for t in json.load(sys.stdin)['tasks']:
    if t['task'] in ('test','typecheck'): print('  ',t['taskId'],t['hash'][:8],[f for f in t['inputs'] if f.endswith(('vite.config.ts','vitest.setup.ts'))])" "$1"; }
  h clean
  sed -i 's/0.5/0.25/' apps/web/vitest.setup.ts; h "setup changed"; git checkout -q apps/web
  sed -i "s#\['./vitest.setup.ts'\]#[]#" apps/web/vite.config.ts; h "web vite.config changed"; git checkout -q apps/web
  echo "export const x = 1;" >> apps/design-guide/vite.config.ts; h "design-guide vite.config changed"; git checkout -q apps/design-guide
  $T run typecheck --filter=@tooday/web 2>&1 | grep -E "Cached|cache (hit|miss)" ; $T run typecheck --filter=@tooday/web 2>&1 | grep -E "Cached|cache (hit|miss)"
  sed -i 's/0.5/0.25/' apps/web/vitest.setup.ts;  $T run typecheck --filter=@tooday/web 2>&1 | grep -E "Cached|cache (hit|miss)"; git checkout -q apps/web
  cd apps/web; printf "Math.random = () => 0.5;\nObject.assign(globalThis, { marker: 'SETUPMARK353' });\n" > vitest.setup.ts
  NODE_ENV=production bun run build 2>&1 | tail -1; find .output -type f | wc -l; echo "## marker files: $(grep -rl SETUPMARK353 .output | wc -l)"; echo "## control (known string): $(grep -rl 'tooday:refreshed-at' .output | wc -l)"; grep -rl "vitest" .output | head ;;
esac
exit 0
