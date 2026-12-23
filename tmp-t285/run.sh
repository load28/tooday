set -uo pipefail
export NO_COLOR=1
V=node_modules/.bin/vitest; I=apps/web/src/features/insights; E=apps/web/src/entities/task
KEEP='RESULT|✓|×|Tests |Test Files|AssertionError'
node_modules/.bin/biome check . ; echo "biome $?"
(cd apps/web && bun run typecheck 2>&1 | tail -20); echo "tsc $?"
bun run lint:deps 2>&1 | grep -E 'violation|error'
echo "=== all"; (cd apps/web && $V run 2>&1 | grep -E '×|FAIL|Tests |Test Files|AssertionError')
cp tmp-t285/remote.test.tsx.txt $I/tmp-remote.test.tsx
echo "=== remote (this PR)"; (cd apps/web && $V run src/features/insights/tmp-remote.test.tsx 2>&1 | grep -E "$KEEP")
echo "=== new tests on f422215"; git show f422215:$E/server-cache.ts > $E/server-cache.ts
(cd apps/web && $V run src/features/insights/insights-row-lock.test.tsx src/entities/task/server-cache.test.ts 2>&1 | grep -E "×|Tests |AssertionError")
echo "=== lock tests on settling (0b998d5)"
for f in $I/insights-screen.tsx $E/server-cache.ts $E/context.tsx; do git show 0b998d5:$f > $f; done
(cd apps/web && $V run src/features/insights/insights-row-lock.test.tsx 2>&1 | grep -E "×|Tests ")
exit 0
