set -uo pipefail
export NO_COLOR=1
(cd apps/web && node_modules/.bin/vitest run src/features/insights/tmpr285.test.tsx 2>&1 | grep -E '^RESULT|Error|×|Tests ')
rm apps/web/src/features/insights/tmpr285.test.tsx
(cd apps/web && node_modules/.bin/vitest run 2>&1 | grep -E '×|FAIL|Error|Tests |Test Files')
node_modules/.bin/biome check apps; echo "biome $?"
(cd apps/web && ../../node_modules/.bin/tsc --noEmit); echo "tsc $?"
