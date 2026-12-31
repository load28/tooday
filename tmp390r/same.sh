set -uo pipefail
export NO_COLOR=1 PATH=$PWD/node_modules/.bin:$PWD/apps/web/node_modules/.bin:$PATH
MAIN=ba4a87ce1e2c20c8112730223ad07416b84f8af7
O=apps/web/src/features/insights/overdue-section.tsx
run() { cp tmp390r/html.test.tsx apps/web/src/features/insights/tmp-r.test.tsx; cp tmp390r/bff.test.ts apps/bff/src/modules/task/tmp-r.test.ts
  (cd apps/bff && bun test src/modules/task/tmp-r.test.ts 2>&1 | grep -aE '^R\||\(fail\)|rror:' | sed "s/^/$1 /")
  (cd apps/web && vitest run src/features/insights/tmp-r.test.tsx 2>&1 | grep -aE 'R\||FAIL|rror:|Tests ' | sed "s/^/$1 /"); }
run branch
cp $O /tmp/o; sed -i 's/Math.max(0, overdue.count - overdue.tasks.length)/overdue.count - overdue.tasks.length/' $O; git diff --stat -- $O; run branch-noclamp; cp /tmp/o $O
rm -f apps/web/src/features/insights/tmp-r.test.tsx apps/bff/src/modules/task/tmp-r.test.ts
(cd apps/web && vitest run src/features/insights src/entities/task 2>&1 | grep -aE 'FAIL|Tests |Test Files')
git fetch -q --depth 1 origin $MAIN; git checkout -q $MAIN -- apps packages
run main
exit 0
