git apply tmp94/292.diff && git apply tmp94/294.diff || exit 1
if [ "$1" = web ]; then (cd apps/web && bun run typecheck; echo "web tsc $?"; NO_COLOR=1 node_modules/.bin/vitest run 2>&1 | tail -8); (cd apps/bff && bun run typecheck; echo "bff tsc $?"); bunx --no-install biome check apps packages | tail -3
else
python3 tmp94/join.py; cd apps/bff; NO_COLOR=1 bun test src/app.test.ts -t '이어 붙이기' 2>&1 | tail -40
echo "=== 292 없이"; cd ../..; git checkout -q -- apps/bff/src/modules; cd apps/bff; NO_COLOR=1 bun test src/app.test.ts -t '이어 붙이기' 2>&1 | tail -30
fi
