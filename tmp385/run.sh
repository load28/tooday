#!/usr/bin/env bash
set -uo pipefail
export PATH=$PWD/node_modules/.bin:$PWD/apps/web/node_modules/.bin:$PATH
BASE=d280252
old() { rm -rf apps/web/src; git checkout -q $BASE -- apps/web/src; }
size() { (cd apps/web && NODE_ENV=production bun run build > /tmp/b 2>&1 || tail -20 /tmp/b); echo "SIZE $1 js=$(cat apps/web/.output/public/assets/*.js | wc -c) br=$(cat apps/web/.output/public/assets/*.js.br | wc -c)"; }
html() { cp tmp385/html.test.tsx apps/web/src/features/auth/tmp-html.test.tsx; (cd apps/web && HTML_OUT=/tmp/$1 NO_COLOR=1 vitest run src/features/auth/tmp-html.test.tsx 2>&1 | grep -E 'Tests|FAIL|Error' ); cat /tmp/$1.* > /tmp/$1; rm apps/web/src/features/auth/tmp-html.test.tsx; }
case $1 in
html) html new; old; html old; wc -l /tmp/old /tmp/new; grep -c '^###' /tmp/new; diff /tmp/old /tmp/new; grep -E '^(###|focus|calls|values)' /tmp/new ;;
mut) cd apps/web; python3 ../../tmp385/mut.py new $2 $3 ;;
gap) old; cd apps/web; python3 ../../tmp385/mut.py old 0 1 ;;
all) biome check apps packages scripts 2>&1 | tail -30; bun run typecheck 2>&1 | grep -E 'error|Tasks:'; bun run lint:deps 2>&1 | tail -5; (cd apps/web && NO_COLOR=1 vitest run 2>&1 | grep -E 'Tests|Test Files|FAIL') ;;
size) size new; old; size old ;;
esac
exit 0
