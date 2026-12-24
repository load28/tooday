#!/usr/bin/env bash
set -uo pipefail
P='apps/web/src/entities/auth/server-cache.ts apps/web/src/router.tsx apps/web/src/features/auth/settings-screen.tsx apps/web/src/features/auth/settings-security.tsx'
kind=$1 arm=${2:-new}
if [ "$arm" = main ]; then git fetch -q --depth=1 origin main; git checkout -q FETCH_HEAD -- $P; fi
if [ "$arm" = replace ]; then sed -i "s#signedOut: () => void router.navigate({ to: '/login' })#signedOut: () => void router.navigate({ to: '/login', replace: true })#" apps/web/src/router.tsx; git diff --stat; fi
V=node_modules/.bin/vitest
case $kind in
checks) bun run typecheck 2>&1 | grep -E "error|Tasks:"; (cd apps/web && NO_COLOR=1 $V run 2>&1 | grep -E 'Tests|Test Files|FAIL|Error:' | sort | uniq | head -40) ;;
trace) cp tmp337/tabs.test.ts apps/web/src/app/tmp337.test.ts; (cd apps/web; ARM=$arm SEEDS=10003999,40004645 BUDGET=50 NO_COLOR=1 $V run src/app/tmp337.test.ts 2>&1 | tail -5); cat /tmp/fuzz; cut -c1-1500 /tmp/trace | sort | uniq -c | sort -rn | head -8 ;;
flaky) for i in 1 2 3 4 5 6 7 8; do (while :; do :; done) & done
  for i in $(seq 1 12); do (cd apps/web && NO_COLOR=1 $V run src/app/session-lost.test.ts src/app/new-task-leave.test.tsx src/entities/auth/server-cache.test.ts src/features/auth/settings-security.test.tsx src/features/auth/settings-screen.test.tsx 2>&1 | grep -E '^ +Tests|FAIL|Duration' | tr '\n' ' '; echo); done; kill $(jobs -p) ;;
mut) python3 -I tmp337/mutants.py ;;
tabs) cp tmp337/tabs.test.ts apps/web/src/app/tmp337.test.ts; ls -d apps/web/$V; for i in 1 2 3 4; do (cd apps/web; ARM=$arm FROM=$((i*10000000)) BUDGET=${3:-300} NO_COLOR=1 timeout 800 $V run src/app/tmp337.test.ts > /tmp/l$i 2>&1) & done; wait; cat /tmp/fuzz; grep -hE "Tests|Error:" /tmp/l* | sort | uniq -c | head; tail -20 /tmp/l1 ;;
chrome) sed -i 's/^    evaluate,$/    evaluate, send,/; s/timeoutMs = 20_000/timeoutMs = 60_000/' scripts/chrome.ts; case $4 in frozen*) sed -i "/BackForwardCache/d" scripts/chrome.ts ;; esac
  (cd apps/web && NODE_ENV=production bun run build 2>&1 | tail -2); if [ $3 = same ]; then H="localhost localhost"; else H="app.tooday.test api.tooday.test"; fi; timeout 960 bun --no-install tmp337/chrome.ts $arm $H $4 ;;
esac
exit 0
