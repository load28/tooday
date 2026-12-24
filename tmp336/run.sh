#!/usr/bin/env bash
cd apps/web/src/entities/task
[ $1 = old ] && cp ../../../../../tmp336/old.test.ts.txt server-cache.test.ts && L=server-cache || L="server-cache task-sync task-sync-cursor commands aggregates project-load open-collection"
for f in $L; do echo "Math.random = () => $2;" >> $f.test.ts; done
cd ../../..; for i in 1 2; do bunx --no-install vitest run $(for f in $L; do echo src/entities/task/$f.test.ts; done) 2>&1 | grep -E " FAIL |Tests |AssertionError" | sort | uniq | cut -c1-220 | sed 's/^/## /'; done
exit 0
