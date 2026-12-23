#!/usr/bin/env bash
set -euo pipefail
cp tmp326/cmp.test.ts apps/bff/src/tmp326.test.ts
git show 316a0ea:apps/bff/src/modules/task/adapters/sql.ts > apps/bff/src/modules/task/adapters/sql-old.ts
(cd apps/bff && SELF=1 SHOW=1 SEEDS=250 NO_COLOR=1 bun test src/tmp326.test.ts 2>&1)
python3 tmp326/mut.py
