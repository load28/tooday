set -uo pipefail
export NO_COLOR=1
E=apps/web/src/entities/task
V=node_modules/.bin/vitest
echo "=== new"; (cd apps/web && $V run src/entities/task/tmp285.test.ts 2>&1 | grep -E 'RESULT|Error|Tests')
rm $E/tmp285.test.ts
echo "--- new tests on old code"; cp $E/summaries.ts $E/insights.ts /tmp/; git show 5c2154b:$E/summaries.ts > $E/summaries.ts; git show 5c2154b:$E/insights.ts > $E/insights.ts
(cd apps/web && $V run src/entities/task/aggregate-retry.test.ts src/features/insights/insights-screen.test.tsx 2>&1 | grep -E '✓|×|Tests ')
cp /tmp/summaries.ts /tmp/insights.ts $E/
echo "=== all"; (cd apps/web && $V run 2>&1 | grep -E '×|FAIL|Tests |Test Files|undefined')
node_modules/.bin/biome check .; echo "biome $?"
(cd apps/web && bun run typecheck 2>&1 | tail -20); echo "tsc $?"
bun run lint:deps 2>&1 | grep -E 'violation|error'
