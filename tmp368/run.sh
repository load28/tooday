#!/usr/bin/env bash
set -uo pipefail
BASE=9df8fdc52133268e9161508794a2090d81162834
F="apps/web/src/shared/ui .dependency-cruiser.cjs"
to_main() { git fetch -q --depth=1 origin $BASE; git checkout -q $BASE -- $F; rm -f apps/web/src/shared/ui/press-button*; }
back() { git checkout -q HEAD -- $F; }
build() { (cd apps/web; rm -rf .output; NODE_ENV=production bun run build > /tmp/b 2>&1 || tail -20 /tmp/b); rm -rf /tmp/out-$1; cp -r apps/web/.output /tmp/out-$1; }
both() { cat /opt/google/chrome/* >/dev/null 2>&1; google-chrome --version; build T352; to_main; build main; back; }
db() { (cd apps/bff; DATABASE_URL=$PG_TEST_URL bun src/migrate.ts > /tmp/mg 2>&1 || tail /tmp/mg); }
case $1 in
det) both; db; timeout 900 bun tmp368/det.ts "${@:2}" ;;
two) both; db; timeout 300 bun tmp368/two.ts Button ;;
table) bash tmp368/table.sh ;;
flow) both; db; timeout 500 bun tmp368/flow.ts ;;
time) both; db; timeout 900 bun tmp368/time.ts 15 ;;
size) both; node tmp368/size.mjs; grep -c . /dev/null; (cd apps/web && node -e "console.log(require('framer-motion/package.json').version)") ;;
mut) timeout 1000 python3 tmp368/mut.py R $2 ;;
extra) cp apps/web/src/shared/ui/press-button.test.tsx /tmp/t.tsx; echo "export * from 'motion-dom';" > apps/web/src/shared/ui/probe.ts; (cd apps/web && ./node_modules/.bin/tsc --noEmit 2>&1 | grep probe | head -3); rm apps/web/src/shared/ui/probe.ts; to_main; sed -e "s#import { PressButton } from '@/shared/ui/press-button';#import { motion } from 'framer-motion';#" -e 's/PressButton/motion.button/g' /tmp/t.tsx > apps/web/src/shared/ui/press-button.test.tsx; (cd apps/web && NO_COLOR=1 ./node_modules/.bin/vitest run --reporter=verbose src/shared/ui/press-button.test.tsx 2>&1 | grep -E '✓|×|Tests|Expected|Received') ;;
rule) bash tmp368/rule.sh ;;
test) for i in $(seq 6); do for j in 1 2 3 4 5 6 7 8; do (while :; do :; done) & done; (cd apps/web && ./node_modules/.bin/vitest run src/shared/ui/press-button.test.tsx 2>&1 | grep -E 'Tests |Duration|FAIL|Received'); kill $(jobs -p) 2>/dev/null; wait 2>/dev/null; done; (cd apps/web && ./node_modules/.bin/vitest run 2>&1 | grep -E 'Tests |Test Files|Duration|FAIL') ;;
hyd) cat /opt/google/chrome/* >/dev/null 2>&1; [ $2 = main ] && to_main; [ $2 = control ] && sed -i "s/initial={{ '--press-dim': 0 }}/initial={{ '--press-dim': typeof window === 'undefined' ? 0.5 : 0 }}/" apps/web/src/shared/ui/card.tsx apps/web/src/shared/ui/row.tsx; db; timeout 500 bun tmp368/hydrate.ts $2 ;;
esac
exit 0
