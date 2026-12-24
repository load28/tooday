#!/usr/bin/env bash
set -uo pipefail
P='apps/web/src/entities/auth/server-cache.ts apps/web/src/router.tsx apps/web/src/features/auth/settings-screen.tsx apps/web/src/features/auth/settings-security.tsx'
kind=$1 arm=${2:-new}
if [ "$arm" = main ]; then git fetch -q --depth=1 origin main; git checkout -q FETCH_HEAD -- $P; fi
case $kind in
checks) bun run typecheck 2>&1 | grep -E "error|Tasks:"; bunx --no-install biome check --diagnostic-level=error apps packages scripts docs 2>&1 | tail -30; bun run lint:deps 2>&1 | grep -E "✘|✔|error"; (cd apps/web && NO_COLOR=1 bunx --no-install vitest run 2>&1 | grep -E 'Tests|Test Files|FAIL|Error:' | sort | uniq | head -40) ;;
mut) python3 tmp321/mutants.py ;;
fuzz) cp tmp321/fuzz.test.ts apps/web/src/app/tmp321.test.ts; for i in 1 2 3 4; do (cd apps/web; ARM=$arm FROM=$((i*10000000)) BUDGET=${3:-240} NO_COLOR=1 timeout 500 bunx --no-install vitest run src/app/tmp321.test.ts > /tmp/l$i 2>&1) & done; wait; cat /tmp/fuzz; grep -hE "Tests|Error:" /tmp/l* | sort | uniq -c | head ;;
chrome) sed -i 's/^    evaluate,$/    evaluate, send,/; s/timeoutMs = 20_000/timeoutMs = 60_000/' scripts/chrome.ts; [ $4 = frozen ] && sed -i "/BackForwardCache/d" scripts/chrome.ts
  (cd apps/web && NODE_ENV=production bun run build 2>&1 | tail -2); if [ $3 = same ]; then H="localhost localhost"; else H="app.tooday.test api.tooday.test"; fi; timeout 700 bun --no-install tmp321/chrome.ts $arm $H $4 ;;
esac
exit 0
