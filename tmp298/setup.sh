#!/usr/bin/env bash
set -euo pipefail
cd apps/web
E=src/entities
mkdir -p $E/task-main $E/task-draft src/tmp298
cp $E/task/*.ts $E/task/*.tsx $E/task-draft/
cp $E/task/*.ts $E/task/*.tsx $E/task-main/
for f in insights.ts summaries.ts; do git show "$MAIN:apps/web/$E/task/$f" > $E/task-main/$f; done
rm $E/task-main/aggregate-reads.ts
rm $E/task-main/*.test.ts* $E/task-draft/*.test.ts*
cp ../../tmp298/draft-aggregate-reads.ts.txt $E/task-draft/aggregate-reads.ts
sed -i 's#@/entities/task/#@/entities/task-main/#' $E/task-main/*
sed -i 's#@/entities/task/#@/entities/task-draft/#' $E/task-draft/*
cp ../../tmp298/world.ts ../../tmp298/compare.test.ts src/tmp298/
sed -i 's/^    insights: aggregates.insights,$/&\n    invalidateAggregates: aggregates.invalidate,/' $E/task/server-cache.ts $E/task-main/server-cache.ts $E/task-draft/server-cache.ts
grep -c invalidateAggregates $E/task*/server-cache.ts
