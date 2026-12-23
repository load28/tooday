export NO_COLOR=1
B=d622be72; T='src/shared/submit-once.test.ts src/app/task-screens-lost-answer.test.tsx src/entities/task/context.test.tsx src/entities/task/server-cache.test.ts src/app/task-screens-offline.test.tsx'
cd apps/web
echo "== 새 코드"; node_modules/.bin/vitest run $T 2>&1 | tail -150
echo "== 전체 웹"; node_modules/.bin/vitest run 2>&1 | tail -40
cd ../..
echo "== biome"; bun run check 2>&1 | tail -80
echo "== typecheck"; bun run typecheck 2>&1 | tail -40
echo "== deps"; bun run lint:deps 2>&1 | tail -10
echo "== 옛 코드"
git fetch -q --depth=1 origin main
git checkout -q FETCH_HEAD -- apps/web/src/entities/task/commands.ts apps/web/src/entities/task/ports.ts apps/web/src/features
(cd apps/web; node_modules/.bin/vitest run src/app/task-screens-lost-answer.test.tsx 2>&1 | grep -E "✓|×|FAIL|Tests|Error:" | head -80)
git checkout -q HEAD -- apps/web/src

echo "== 변이"; python3 tmp277/mutations.py
