set -uo pipefail
S=apps/web/src/entities/task/summaries.ts
D=$(find -L node_modules/.bun -maxdepth 6 -path '*node_modules/@tanstack/db/package.json' | head -1 | xargs dirname)
R=$(find -L node_modules/.bun -maxdepth 6 -path '*node_modules/@tanstack/react-db/package.json' | head -1 | xargs dirname)
Q=$(find -L node_modules/.bun -maxdepth 6 -path '*node_modules/@tanstack/query-db-collection/package.json' | head -1 | xargs dirname)
grep '"version"' $D/package.json $R/package.json $Q/package.json
for f in $D/src/collection/lifecycle.ts $D/src/collection/cleanup-queue.ts $D/src/collection/changes.ts $R/src/useLiveSuspenseQuery.ts $R/src/useLiveQuery.ts $Q/src/query.ts; do echo "=====FILE $f"; cat $f; done
cp tmp319/leave.test.tsx.txt apps/web/src/entities/task/tmp319.test.tsx
vt() { (cd apps/web && bunx --no-install vitest run "$@" 2>&1); }
echo =====TEST
LABEL=PR vt --environment jsdom src/entities/task/tmp319.test.tsx | grep -E '^##|Tests|FAIL|Error'
git show 3236026:$S > $S
LABEL=main vt --environment jsdom src/entities/task/tmp319.test.tsx | grep -E '^##|Tests|FAIL|Error'
exit 0
