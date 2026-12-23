status=0
bunx --no-install biome check apps packages || status=1
(cd apps/bff && bun run typecheck) || status=1
bun run lint:deps || status=1
(cd apps/bff && NO_COLOR=1 bun test src/modules/task src/app.test.ts 2>&1 | grep -v "^(pass)" | tail -60) || status=1
python3 tmp94/t276.py
exit $status
