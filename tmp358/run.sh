set -uo pipefail
case $1 in
pre) (cd apps/web; NO_COLOR=1 bunx --no-install vitest run src/app/day-change 2>&1 | grep -E '×|Tests  ') ;;
fmt) bunx --no-install biome check --write --diagnostic-level=error apps scripts 2>&1 | tail -30; bun run typecheck 2>&1 | grep -E "error|Failed|Tasks:"; bun run lint:deps 2>&1 | grep -E "✘|error"; git diff -- apps scripts ;;
web) (cd apps/web; NO_COLOR=1 bunx --no-install vitest run 2>&1 | grep -E 'FAIL|Tests  ') ;;
screens) NO_COLOR=1 bun test ./scripts/signed-in-screens.test.ts 2>&1 | grep -aE '^\(fail\)|^ *[0-9]+ (pass|fail)' ;;
blank) python3 tmp358/blank.py; NO_COLOR=1 bun test ./scripts/signed-in-screens.test.ts -t T358 2>&1 | grep -aE '^\(fail\)|^ *[0-9]+ (pass|fail)|^\+' ;;
mut) timeout 1000 python3 tmp358/mut.py $2 ${3:-} ;;
esac
exit 0
