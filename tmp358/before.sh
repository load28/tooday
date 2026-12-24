git fetch -q --depth=1 origin main; cp apps/web/src/app/day-change.test.tsx /tmp/d
git checkout -q FETCH_HEAD -- apps/web; rm -f apps/web/src/shared/today*
echo "@@ main의 웹에 새 테스트"
(cd apps/web && NO_COLOR=1 bunx --no-install vitest run src/app/day-change 2>&1 | grep -E 'FAIL|Tests  |✓|×' | awk '!x[$0]++')
NO_COLOR=1 timeout 300 bun test ./scripts/signed-in-screens.test.ts -t T358 2>&1 | grep -aE '^\((pass|fail)\)|^ *[0-9]+ (pass|fail)' | sed 's/^(pass)/PASS/'
