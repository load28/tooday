set -uo pipefail
echo "== typecheck"; node_modules/.bin/turbo run typecheck 2>&1 | tail -15
echo "== biome"; node_modules/.bin/biome check apps/web/src apps/bff/src 2>&1 | grep -v tmp-real | tail -8
export DATABASE_URL="$PG_TEST_URL" BFF_PORT=3902 BFF_ALLOWED_ORIGINS=http://localhost:3000
(cd apps/bff && bun src/index.ts > /tmp/bff.log 2>&1 &)
for i in $(seq 30); do curl -s -o /dev/null http://127.0.0.1:3902/ && break; sleep 1; done
echo "== real bff"; (cd apps/web && NO_COLOR=1 node_modules/.bin/vitest run src/app/tmp-real-bff.test.tsx --reporter=verbose 2>&1 | tail -90)
tail -5 /tmp/bff.log
mv apps/web/src/app/tmp-real-bff.test.tsx /tmp/
echo "== web all"; (cd apps/web && NO_COLOR=1 node_modules/.bin/vitest run 2>&1 | tail -12)
echo "== mutations"; python3 tmp-review/mut.py
git status --short | head
echo "== old product, new screen tests"
git checkout -q d622be75c75c25ba38295f9b9d502676c5513b2d -- apps/web/src/entities/task apps/web/src/features
(cd apps/web && NO_COLOR=1 node_modules/.bin/vitest run src/app/task-screens-lost-answer.test.tsx 2>&1 | grep -E "FAIL|Tests|✓|×" | sort -u | head -40)
