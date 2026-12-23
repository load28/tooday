set -uo pipefail
export NO_COLOR=1
case $1 in
  m*) python3 tmp292/mutate.py bff ${1#m} ;;
  measure)
    git apply tmp292/app.patch
    cp tmp292/review292.test.ts.txt apps/bff/src/modules/task/adapters/review292.test.ts
    cp tmp292/web292.test.ts.txt apps/web/src/app/review292.test.ts
    (cd apps/bff && SEEDS=100 bun test src/modules/task/adapters/review292.test.ts 2>&1 | tail -80)
    (cd apps/bff && bun test src/app.test.ts -t REVIEW292 2>&1 | grep -E '^\((pass|fail)|^ *[0-9]+ (pass|fail)')
    (cd apps/web && bun run test src/app/review292.test.ts 2>&1 | tail -40) ;;
  web) python3 tmp292/mutate.py web ;;
esac
