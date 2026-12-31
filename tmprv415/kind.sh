R=$PWD; export PATH=$R/node_modules/.bin:$R/apps/bff/node_modules/.bin:$PATH
S=packages/shared/src/sync.ts; A=apps/bff/src/modules/task/adapters
tc() { (cd apps/bff && tsc --noEmit 2>&1 | grep 'error TS' | cut -c1-230 || true); echo "M|   (끝)"; }
echo "M| 0 바꾸지 않음"; tc
(cd apps/bff && NO_COLOR=1 bun test src/modules/task/adapters/memory/sync-reader.test.ts 2>&1 | grep -aE 'pass|fail'; bun test --reporter=junit --reporter-outfile=/tmp/j.xml src/modules/task/adapters/memory/sync-reader.test.ts >/dev/null 2>&1; grep -o 'testcase name="[^"]*"' /tmp/j.xml | sed 's/^/M| /')
sed -i "s/  v.object({ kind: v.literal('projects') }),/&\n  v.object({ kind: v.literal('unfinished') }),/" $S; echo "M| 1 종류만 더함"; tc
sed -i "s/^    case 'projects':/    case 'unfinished':\n&/" $A/tasks-in-scope.ts
sed -i "s/^    projects: (reader) => reader.snapshot.*/&\n    unfinished: (reader) => reader.snapshot({ userId: USER, scope: { kind: 'unfinished' } }),/" $A/sql/sync-reader.test.ts
echo "M| 2 +tasksInScope와 SQL 표에 적음"; tc
sed -i "s/^  projects: ({ reader }) => reader.snapshot.*/&\n  unfinished: ({ reader }) => reader.snapshot({ userId: USER, scope: { kind: 'unfinished' } }),/" $A/memory/sync-reader.test.ts
echo "M| 3 +메모리 표에 적음"; tc
exit 0
