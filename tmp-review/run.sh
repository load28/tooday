set -uo pipefail
echo "== reopen"; (cd apps/web && NO_COLOR=1 node_modules/.bin/vitest run src/app/tmp-reopen.test.tsx 2>&1 | tail -30)
echo "== mutation"; python3 tmp-review/mut.py
echo "== old product"
git checkout -q d622be75c75c25ba38295f9b9d502676c5513b2d -- apps/web/src/entities/task apps/web/src/features || exit 1
(cd apps/web && NO_COLOR=1 node_modules/.bin/vitest run src/app/task-screens-lost-answer.test.tsx 2>&1 | grep -E "^ FAIL|Tests " | sort -u)
