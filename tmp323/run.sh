#!/usr/bin/env bash
set -uo pipefail
cp tmp323/e2e.test.ts /tmp/; rm -r tmp323
bunx --no-install biome check --diagnostic-level=error . 2>&1 | tail -60
git fetch -q --depth=1 origin main; git checkout -q FETCH_HEAD -- apps/bff/src; rm -f apps/bff/src/platform/number-limits*.ts apps/bff/src/modules/auth/cookies.test.ts; cp /tmp/e2e.test.ts apps/bff/src/tmp323.test.ts
(cd apps/bff && NO_COLOR=1 bun test src/tmp323.test.ts 2>&1 | grep -E "##|error|fail|pass" | head -60)
exit 0
