#!/usr/bin/env bash
set -uo pipefail
web() { (cd apps/web && NO_COLOR=1 timeout 300 bunx --no-install vitest run "$@" 2>&1); }
case $1 in
src) grep -rn 'settleOwner\|_rendered' $(dirname $(readlink -f apps/web/node_modules/@tanstack/react-router))/react-router/src; sed -n 1,140p $(dirname $(readlink -f apps/web/node_modules/@tanstack/react-router))/react-router/src/Matches.tsx; exit 0; P=$(dirname $(readlink -f apps/web/node_modules/@tanstack/react-router)); mkdir /tmp/s; cp -rL $P/router-core/src /tmp/s/core; cp -rL $P/react-router/src /tmp/s/react; (cd /tmp/s; grep -rn "resolvedLocation" --include=*.ts --include=*.tsx . | cut -c1-220; tar cJ core/load-client.ts core/ssr/ssr-client.ts react/Transitioner.tsx react/Match.tsx | base64 -w 200) ;;
all) bun run typecheck 2>&1 | grep -E "error|Tasks:"; bunx --no-install biome check --diagnostic-level=error apps packages scripts 2>&1 | tail -40; bun run lint:deps 2>&1 | grep -E "✘|error"; web --reporter=dot | grep -E 'Tests|FAIL|Error:|❯ src' | sort -u | head -60 ;;
probe) cp tmp315/probe.test.tsx.txt apps/web/src/app/probe.test.tsx; web src/app/probe.test.tsx | grep -E "##|Tests|Error" ;;
main) git fetch -q --depth=1 origin main; git show FETCH_HEAD:apps/web/src/features/tasks/task-detail-screen.tsx > apps/web/src/features/tasks/task-detail-screen.tsx || exit 1; web src/app/task-detail-delete.test.tsx --reporter=verbose | grep -E '^ *(✓|×)|Tests ' ;;
mut) python3 tmp315/mut.py x ;;
chrome) (cd apps/web && NODE_ENV=production bun run build 2>&1 | tail -1); if [ $2 = same ]; then H="localhost localhost"; else H="app.tooday.test api.tooday.test"; fi; timeout 600 bun --no-install tmp315/chrome.ts new $H | cut -c1-600 ;;
esac
exit 0
