#!/usr/bin/env bash
set -uo pipefail
main() { [ "$1" != main ] || git apply -R tmp318/new.diff || exit 1; }
T=apps/web/src/entities/task/tmp318.test.ts
job=$1; shift
case $job in
chk) bun run typecheck 2>&1 | grep -E "error|Tasks:"; ./node_modules/.bin/biome check --diagnostic-level=error apps packages 2>&1 | tail -30; bun run lint:deps 2>&1 | grep -E "✘|error|no dependency"; (cd apps/web && timeout 400 ./node_modules/.bin/vitest run 2>&1 | grep -E 'Tests|Test Files|FAIL|Error:|❯ src' | sort | uniq | head -60) ;;
probe) main $1; [ $1 != leak ] || sed -i 's/answers: new WeakMap()/answers: new Map() as unknown as WeakMap<object, Promise<void>>/' apps/web/src/entities/task/held-scopes.ts; cp tmp318/probe.test.ts $T; (cd apps/web; OUT=/tmp/o timeout 400 ./node_modules/.bin/vitest run $(basename $T .test.ts) 2>&1 | grep -E 'Tests|FAIL|Error|Unhandled' | sort | uniq -c | sort -rn | head -20); sed "s/^##/## [$1]/" /tmp/o ;;
mut) timeout 800 python3 tmp318/mut.py T318 ;;
fz) main $1; cp tmp318/fuzz.test.ts $T; export STEPS=25 MID=1 STUCK=1 BUDGET=${3:-150}; for i in 1 2 3 4; do (cd apps/web; [ $i -gt 2 ] && export VARY=1; [ $((i%2)) = 0 ] && export INIT=1; FROM=$((i*10000000+$2)) OUT=/tmp/w$i timeout 500 ./node_modules/.bin/vitest run $(basename $T .test.ts) > /tmp/l$i 2>&1) & done; wait; for i in 1 2 3 4; do echo "## [$1] $i $(cut -c1-900 /tmp/w$i | tr '\n' ' ')"; tail -3 /tmp/l$i | grep -i error; done ;;
chrome) main $1; sed -i 's/timeoutMs = 20_000/timeoutMs = 60_000/' scripts/chrome.ts; (cd apps/web && NODE_ENV=production bun run build 2>&1 | tail -2); if [ $2 = same ]; then H="localhost localhost"; else H="app.tooday.test api.tooday.test"; fi; timeout 500 bun --no-install tmp318/chrome.ts $1 $H askonce ;;
esac
exit 0
