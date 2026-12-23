set -uo pipefail
export NO_COLOR=1
E=apps/web/src/entities/task; N=apps/web/src/features/insights/insights-screen.tsx
V=node_modules/.bin/vitest
T="src/entities/task/tmpr285.test.ts src/features/insights/tmpr285.test.tsx"
show() { (cd apps/web && $V run $T 2>&1 | grep -E 'RESULT|Error|×|Tests |tmpr285.*:[0-9]+:'); }
echo "=== PR"; show
echo "=== old code"; cp $E/summaries.ts $E/insights.ts /tmp/; for f in summaries insights; do git show origin/main:$E/$f.ts > $E/$f.ts; done; show; cp /tmp/summaries.ts /tmp/insights.ts $E/
echo "=== lock held while paused"; cp $N /tmp/; sed -i "s/!insights.isFetching \&\& settling/insights.fetchStatus === 'idle' \&\& settling/; s/\[insights.isFetching, settling\]/[insights.fetchStatus, settling]/" $N; git diff $N; (cd apps/web && $V run src/features/insights 2>&1 | grep -E 'RESULT lock|×|Tests '); cp /tmp/insights-screen.tsx $N
rm $E/tmpr285.test.ts apps/web/src/features/insights/tmpr285.test.tsx
echo "=== all"; (cd apps/web && $V run 2>&1 | grep -E '×|FAIL|Tests |Test Files')
node_modules/.bin/biome check apps docs; echo "biome $?"
(cd apps/web && node_modules/.bin/tsc --noEmit || ../../node_modules/.bin/tsc --noEmit); echo "tsc $?"
bun run lint:deps 2>&1 | tail -4
