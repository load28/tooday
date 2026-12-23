T=$1; status=0
git apply tmp94/$T.diff || exit 1
case $T in
T278) FILES="src/platform src/modules src/app.test.ts"
  mkdir -p apps/bff/src/old94
  git show origin/main:apps/bff/src/modules/auth/refresh-token-sweeper.ts > apps/bff/src/old94/refresh-token-sweeper.ts
  git show origin/main:apps/bff/src/modules/task/tombstone-sweeper.ts > apps/bff/src/old94/tombstone-sweeper.ts
  git show origin/main:apps/bff/src/platform/db/audit-retention.ts > apps/bff/src/old94/audit-retention.ts
  cp tmp94/compare/t278.test.ts apps/bff/src/old94/compare.test.ts
  (cd apps/bff && NO_COLOR=1 bun test src/old94/compare.test.ts 2>&1 | tail -40); rm -r apps/bff/src/old94;;
T279) FILES="src";;
T277) (cd apps/web && bun run typecheck; NO_COLOR=1 node_modules/.bin/vitest run 2>&1 | tail -80)
  git diff -- apps/web/src > /tmp/all.diff; git checkout -q -- apps/web/src/features apps/web/src/entities/task/commands.ts
  echo "== 옛 코드"; (cd apps/web && NO_COLOR=1 node_modules/.bin/vitest run src/app/task-screens-lost-answer.test.tsx 2>&1 | grep "✓\|×\|Tests")
  git checkout -q -- apps/web; git apply /tmp/all.diff
  bunx --no-install biome check apps packages 2>&1 | tail -60; bun run lint:deps | tail -5; exit 0;;
*) FILES="src/modules/task src/app.test.ts";;
esac
bunx --no-install biome check apps packages 2>&1 | tail -60 || status=1
(cd apps/bff && bun run typecheck) || status=1
bun run lint:deps || status=1
(cd apps/bff && NO_COLOR=1 bun test $FILES > /tmp/out 2>&1; echo "test exit $?"; grep -A12 "^(fail)\|^error:" /tmp/out | head -120; tail -6 /tmp/out)
echo "status $status"
