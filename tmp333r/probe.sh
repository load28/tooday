#!/usr/bin/env bash
T=apps/web/src/entities/task
sed -i 's/^  const heard = new Map<string, number>();/&\n  (globalThis as unknown as { heardSizes?: Map<string, number>[] }).heardSizes?.push(heard);/' $T/synced-rows.ts
cp tmp333r/probe.test.ts.txt $T/tmp333.test.ts
cd apps/web && bunx --no-install vitest run src/entities/task/tmp333.test.ts 2>&1 | tail -40
