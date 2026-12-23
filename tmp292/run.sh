set -uo pipefail
export NO_COLOR=1
(cd apps/bff && bun test src 2>&1 | tail -6)
python3 tmp292/mutate.py bff
python3 tmp292/mutate.py web
git apply tmp292/app.patch
cp tmp292/review292.test.ts.txt apps/bff/src/modules/task/adapters/review292.test.ts
cp tmp292/web292.test.ts.txt apps/web/src/app/review292.test.ts
(cd apps/bff && SEEDS=150 bun test src/modules/task/adapters/review292.test.ts 2>&1 | tail -80)
(cd apps/bff && bun test src/app.test.ts -t REVIEW292 2>&1 | grep -v '^(skip)' | tail -60)
(cd apps/web && ../../node_modules/.bin/vitest run src/app/review292.test.ts 2>&1 | tail -40)
echo done
