set -uo pipefail
export NO_COLOR=1
E=apps/web/src/entities/task
V=node_modules/.bin/vitest
echo "=== new"; (cd apps/web && $V run src/entities/task/tmp285.test.ts 2>&1 | grep -E 'RESULT|Error|Tests')
echo "=== old"; git stash list; cp $E/summaries.ts $E/insights.ts /tmp/; git show 5c2154b:$E/summaries.ts > $E/summaries.ts; git show 5c2154b:$E/insights.ts > $E/insights.ts
(cd apps/web && $V run src/entities/task/tmp285.test.ts 2>&1 | grep -E 'RESULT|Error|Tests')
echo "--- new tests on old code"; (cd apps/web && $V run src/entities/task/aggregate-retry.test.ts src/features/insights/insights-screen.test.tsx 2>&1 | grep -E '✓|×|Tests|AssertionError')
cp /tmp/summaries.ts /tmp/insights.ts $E/
echo "=== source"
Q=$(find node_modules apps/web/node_modules -path '*query-core/build/modern/retryer.js' | head -1); grep version $(dirname $Q)/../../package.json | head -1; cat $Q
D=$(find node_modules apps/web/node_modules -path '*query-db-collection/dist/esm/query.js' | head -1); grep -n "retry\|unsubscribe\|subscribers" $D | head -60
rm $E/tmp285.test.ts
echo "=== all"; (cd apps/web && $V run 2>&1 | grep -vE '✓' | tail -60)
node_modules/.bin/biome check apps packages docs; echo "biome $?"
(cd apps/web && node_modules/.bin/tsc --noEmit || ../../node_modules/.bin/tsc --noEmit); echo "tsc $?"
bun run lint:deps 2>&1 | tail -4
