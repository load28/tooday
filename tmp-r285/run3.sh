set -uo pipefail
export NO_COLOR=1
cd apps/web
node_modules/.bin/vitest run src/entities/task/tmpr285m.test.ts src/features/insights/tmpr285u.test.tsx 2>&1 | grep -E '^RESULT|^COUNTS|AssertionError|TypeError|×|Tests '
