#!/usr/bin/env bash
set -uo pipefail
export PATH=$PWD/node_modules/.bin:$PWD/apps/web/node_modules/.bin:$PATH
W=apps/web/src/features/auth
walk() { cp tmp404r/walk.test.tsx $W/tmp-walk.test.tsx; (cd apps/web && OUT=/tmp/$1 SEEDS=${2:-60} NO_COLOR=1 vitest run src/features/auth/tmp-walk.test.tsx 2>&1 | grep -E 'Tests|FAIL|Error' | sort | uniq -c | head -20 ); rm $W/tmp-walk.test.tsx; }
case $1 in
walk) walk new; cp -r apps/web/src /tmp/newsrc; rm -rf apps/web/src; git checkout -q d280252 -- apps/web/src; walk old; walk old2; echo "#### old vs old"; python3 tmp404r/cmp.py /tmp/old /tmp/old2; echo "#### old vs new"; python3 tmp404r/cmp.py /tmp/old /tmp/new
  rm -rf apps/web/src; cp -r /tmp/newsrc apps/web/src
  for m in "logout-sheets.tsx|    logout.reset();" "change-password-sheet.tsx|    form.reset();" "logout-sheets.tsx|    if (logout.isPending) return;"; do f=$W/${m%%|*}; cp $f /tmp/keep; grep -vF "${m#*|}" /tmp/keep > $f; walk ctl 20; head -540 /tmp/old > /tmp/old20; echo "#### control $m"; python3 tmp404r/cmp.py /tmp/old20 /tmp/ctl | grep -E 'RESULT|FIRST|STATES'; cp /tmp/keep $f; done ;;
mut) cd apps/web; python3 ../../tmp404r/mut.py ;;
all) biome check apps packages scripts 2>&1 | tail -5; bun run typecheck 2>&1 | grep -E 'error|Tasks:'; bun run lint:deps 2>&1 | tail -4; (cd apps/web && NO_COLOR=1 vitest run 2>&1 | grep -E 'Tests|Test Files|FAIL')
 echo '### new product code, old tests'; git checkout -q d280252 -- $W/settings-screen.test.tsx; sed -i 's/logout\.cancel/t.settings.cancel/; s/security\.cancel/t.settings.cancel/' $W/settings-screen.test.tsx; (cd apps/web && NO_COLOR=1 vitest run src/features/auth 2>&1 | grep -E 'Tests|Test Files|FAIL|Error:') ;;
esac
exit 0
