#!/usr/bin/env bash
set -uo pipefail
export PATH=$PWD/node_modules/.bin:$PWD/apps/web/node_modules/.bin:$PWD/apps/bff/node_modules/.bin:$PATH
ap() { for d in ${1//+/ }; do [ $d = main ] || git apply --index tmp121/$d.diff || exit 1; done; }
case $1 in
bff) ap $2; shift 2; (cd apps/bff && NO_COLOR=1 timeout 700 bun test "$@" 2>&1 | grep -aE '^\(fail\)|error:|^ *[0-9]+ (pass|fail)|Expected|Received' | head -80) ;;
all) ap $2; biome check --write --diagnostic-level=error apps packages scripts >/dev/null 2>&1; echo "#FMT"; git diff; echo "#END"; bun run typecheck 2>&1 | grep -E 'error|Tasks:'; bun run lint:deps 2>&1 | grep -E '✘|error'; biome check apps packages scripts 2>&1 | tail -30 ;;
web) ap $2; shift 2; (cd apps/web && timeout 500 vitest run "$@" 2>&1 | grep -E 'Tests|FAIL|Error:|❯ src' | sort | uniq | head -60) ;;
mut) [ ! -f tmp121/$2.diff ] || ap $2; timeout 1000 python3 tmp121/mut.py $2 ${3:-0/1} ;;
screens) ap $2; bun test ./scripts/chrome.test.ts ./scripts/signed-in-screens.test.ts 2>&1 | grep -E 'pass$|fail|rror|xpected|eceived' | head -40 ;;
chrome) t=$2; for v in ${@:3}; do git reset -q --hard; git clean -fdq apps; python3 tmp121/v.py $v || exit 1; (cd apps/web && NODE_ENV=production bun run build > /tmp/b 2>&1 || tail -20 /tmp/b); VARIANT=$v timeout 400 bun test ./tmp121/$t.test.ts 2>&1 | grep -E 'M\||rror|fail' | head -80; done ;;
audit) for d in main $2; do git reset -q --hard; [ $d = main ] || git apply --index tmp121/$d.diff; echo "== $d"; bun install --frozen-lockfile 2>&1 | tail -4; for l in high moderate low; do bun audit --prod --audit-level=$l >/tmp/a 2>&1; echo "-- $l exit $?"; grep -E "^[a-z].*@|high:|moderate:|low:" /tmp/a; done; git status --short; done; bun run typecheck 2>&1 | grep -E "error|Tasks:"; (cd apps/web && bun run build 2>&1 | tail -3) ;;
lint) biome lint --only=suspicious/noUnnecessaryConditions --max-diagnostics=none apps packages 2>&1 | grep -aE '^[a-z].*:[0-9]+:[0-9]+ lint|Found|Checked|unknown|rror' | sort | head -150 ;;
afix) sed -i 's/"ws": "^8.23.0"/"ws": "^8.23.4"/' package.json; bun install --lockfile-only 2>&1 | tail -3; echo "== override"; git diff --stat; git diff -U0 bun.lock | grep '^[-+]' | cut -c1-110; bun audit fix --help 2>&1 | head -30; bun audit fix 2>&1 | tail -20; echo "== fix"; git diff --stat; git diff -U0 | grep '^[-+]' | cut -c1-110; bun audit --prod --audit-level=moderate >/dev/null 2>&1; echo "exit $?"; git reset -q --hard; sed -i 's/"ws": "^8.23.0"/"ws": "^8.23.4"/' package.json; bun update semver --lockfile-only 2>&1 | tail -3; echo "== update"; git diff -U0 | grep '^[-+]' | cut -c1-110 ;;
afix2) sed -i 's/"ws": "^8.23.0"/"ws": "^8.23.4"/' package.json; bun install --lockfile-only 2>&1 | tail -1; bun audit fix --ignore=GHSA-fchq-xxfc-3c5m 2>&1 | tail -20; git diff --stat; git diff > /tmp/x; cat > /tmp/y tmp121/T391.diff; diff /tmp/x /tmp/y && echo SAME; for p in ws semver; do bun why $p 2>&1 | head -40; done ;;
half) ap $2; cp apps/web/src/shared/ui/input.tsx /tmp/i; sed -i 's/if (isHeldEnter(event)) event.preventDefault();//' apps/web/src/shared/ui/input.tsx; bun test ./scripts/signed-in-screens.test.ts -t 'T389|T383' 2>&1 | grep -E 'pass|fail|xpected|eceived|submits' | head -30 ;;
ihtml) for d in main T390; do git reset -q --hard; [ $d = main ] || git apply --index tmp121/$d.diff; cp tmp121/insights-html.test.tsx apps/web/src/features/insights/; (cd apps/web && vitest run src/features/insights/insights-html.test.tsx 2>&1 | grep -E 'HASH|rror|passed|failed' | sed "s/^/$d /"); rm apps/web/src/features/insights/insights-html.test.tsx; done ;;
esac
exit 0
