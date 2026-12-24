#!/usr/bin/env bash
set -uo pipefail
BASE=9df8fdc
F="apps/web/src/shared/ui .dependency-cruiser.cjs"
to_main() { git fetch -q --depth=1 origin $(git ls-remote origin refs/heads/main | cut -f1); git checkout -q FETCH_HEAD -- $F; rm -f apps/web/src/shared/ui/press-button*; }
back() { git checkout -q HEAD -- $F; }
build() { (cd apps/web; rm -rf .output; NODE_ENV=production bun run build > /tmp/b 2>&1 || tail -20 /tmp/b); rm -rf /tmp/out-$1; cp -r apps/web/.output /tmp/out-$1; }
both() { cat /opt/google/chrome/* >/dev/null 2>&1; build T352; to_main; build main; back; }
db() { (cd apps/bff; DATABASE_URL=$PG_TEST_URL bun src/migrate.ts > /tmp/mg 2>&1 || tail /tmp/mg); }
case $1 in
chk) bun run typecheck 2>&1 | grep -E "error|Tasks:"; bunx --no-install biome check --diagnostic-level=error apps packages scripts .dependency-cruiser.cjs 2>&1 | tail -40; bash tmp352/rule.sh ;;
web) (cd apps/web && bunx --no-install vitest run 2>&1 | grep -E 'Tests|Test Files|FAIL|Error:|❯ src|Duration' | sort | uniq | head -60); [ "${2:-}" = main ] && { cp apps/web/src/shared/ui/press-button.test.tsx /tmp/t.tsx; to_main; sed -e "s#import { PressButton } from '@/shared/ui/press-button';#import { motion } from 'framer-motion';#" -e 's/PressButton/motion.button/g' /tmp/t.tsx > apps/web/src/shared/ui/press-button.test.tsx; echo "## main 코드에서"; (cd apps/web && NO_COLOR=1 bunx --no-install vitest run src/shared/ui/press-button.test.tsx 2>&1 | grep -E '✓|×|Tests|Expected|Received|^\s+[-+] ' | head -40); } ;;
mut) timeout 780 python3 tmp352/mut.py T352 ${2:-0/1} ;;
size) for l in T352 main; do [ $l = main ] && to_main; (cd apps/web; NODE_ENV=production bunx --no-install vite build --sourcemap > /tmp/b 2>&1 || tail -30 /tmp/b); echo "#### $l"; node tmp352/bundle.mjs 1 | grep -E "^## file index|^## file|motion|^==" | head -40; done ;;
press) both; db; shift; timeout 900 bun tmp352/press.ts "$@" ;;
time) both; db; timeout 800 bun tmp352/time.ts time$2 main T352 ;;
bench) bash tmp352/bench.sh ;;
hyd) cat /opt/google/chrome/* >/dev/null 2>&1; [ $2 = main ] && to_main; db; timeout 500 bun tmp352/hydrate.ts $2 ;;
esac
exit 0
