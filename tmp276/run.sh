set -uo pipefail
export NO_COLOR=1
BFF='bun test src/modules/task src/app.test.ts'
case $1 in
  static)
    bun run typecheck; echo "typecheck=$?"
    bunx biome check --write apps/bff/src apps/web/src packages/shared/src; echo "biome=$?"
    echo '--- format diff'; git diff
    bun run lint:deps; echo "deps=$?"
    (cd apps/bff && bun test src 2>&1 | tail -8); echo "bff=${PIPESTATUS[0]}"
    (cd apps/web && ../../node_modules/.bin/vitest run 2>&1 | tail -15) ;;
  before)
    git checkout origin/main -- apps/bff/src/modules/task/adapters/sql.ts apps/bff/src/modules/task/adapters/memory.ts
    (cd apps/bff && $BFF 2>&1 | grep -E '^\(fail\)|^ *[0-9]+ (pass|fail)')
    cp tmp276/probe.py /tmp/ && python3 /tmp/probe.py
    (cd apps/web && ../../node_modules/.bin/vitest run src/app/tmp276 2>&1 | tail -30) ;;
  web) python3 tmp276/mutate.py web 0 1 ;;
  bff*) python3 tmp276/mutate.py bff ${1#bff} 3 ;;
esac
