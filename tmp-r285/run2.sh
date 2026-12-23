set -uo pipefail
export NO_COLOR=1
E=apps/web/src/entities/task; N=apps/web/src/features/insights/insights-screen.tsx
show() { (cd apps/web && node_modules/.bin/vitest run src/features/insights/tmpr285.test.tsx 2>&1 | grep -E '^RESULT|Error|×|Tests '); }
echo "=== PR"; show
echo "=== fetchStatus"; cp $N /tmp/; sed -i "s/!insights.isFetching \&\& settling/insights.fetchStatus === 'idle' \&\& settling/; s/\[insights.isFetching, settling\]/[insights.fetchStatus, settling]/" $N; show; cp /tmp/insights-screen.tsx $N
echo "=== old code"; for f in summaries insights; do git show 5c2154b:$E/$f.ts > $E/$f.ts; done; show
