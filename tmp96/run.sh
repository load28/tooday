#!/usr/bin/env bash
set -uo pipefail
cp tmp96/pool-jobs.txt apps/bff/src/tmp-pool-jobs.test.ts
cp tmp96/monopoly.txt apps/bff/src/tmp-monopoly.test.ts
cp tmp96/aggregates.txt apps/web/src/entities/task/tmp-aggregates.test.ts
(cd apps/bff && bun test src/tmp-pool-jobs.test.ts 2>&1 | tail -60)
(cd apps/bff && bun test src/tmp-monopoly.test.ts 2>&1 | tail -60)
(cd apps/web && bunx vitest run src/entities/task/tmp-aggregates.test.ts 2>&1 | tail -60)
