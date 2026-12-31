#!/usr/bin/env bash
set -uo pipefail
export PATH=$PWD/node_modules/.bin:$PWD/apps/web/node_modules/.bin:$PWD/apps/bff/node_modules/.bin:$PATH
case $1 in
all) bun run typecheck 2>&1 | grep -E 'error|Tasks:'; bun run lint:deps 2>&1 | tail -5; biome check apps packages scripts 2>&1 | tail -30; (cd apps/bff && NO_COLOR=1 timeout 700 bun test 2>&1 | grep -aE '^\(fail\)|error:|^ *[0-9]+ (pass|fail|skip)' | head -60) ;;
mut) python3 tmp395/mut.py T395 ;;
chrome) (cd apps/web && NODE_ENV=production bun run build > /tmp/b 2>&1 || tail -20 /tmp/b); google-chrome --version
  for v in main T395; do [ $v = T395 ] || sed -i.bak '/maxAge: PREFLIGHT/d' apps/bff/src/app.ts; echo "M|$v maxAge 줄 $(grep -c 'maxAge:' apps/bff/src/app.ts)"
  for t in saves scenes; do VARIANT=$v timeout 300 bun test ./tmp395/$t.test.ts 2>&1 | grep -E 'M\||rror|fail'; done; [ $v = T395 ] || mv apps/bff/src/app.ts.bak apps/bff/src/app.ts; done ;;
esac
exit 0
