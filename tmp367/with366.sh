set -uo pipefail
rm -f apps/bff/src/zz-old-app.test.ts
git diff ca308ca 5fd7c7b -- . ':!docs/tasks/index.md' | git apply && echo applied 366
(cd apps/bff && bunx --no-install tsc --noEmit) && echo tsc ok
bunx --no-install biome check apps/bff/src scripts && echo biome ok
bun run lint:deps && echo lintdeps ok
bun test ./scripts/lint-deps.test.ts 2>&1 | tail -5
