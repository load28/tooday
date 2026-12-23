set -uo pipefail
cp tmp97/diag290.ts.txt apps/web/src/entities/task/diag290.test.ts
grep -v '^$' apps/web/src/entities/task/server-cache.ts | wc -l
for c in normal leave back back2; do echo "######## $c"; (cd apps/web && CASE=$c NO_COLOR=1 timeout 100 bun run test src/entities/task/diag290.test.ts --disable-console-intercept --dangerouslyIgnoreUnhandledErrors > /tmp/$c.log 2>&1); grep -aE "^DIAG|Tests |Error" /tmp/$c.log | cut -c1-600 | head -90; done
D=$(find -L node_modules apps/web/node_modules node_modules/.bun -maxdepth 6 -path '*@tanstack/db' 2>/dev/null | head -1); echo "SRC $D"
find -L "$D" -name 'cleanup-queue.*' | head; F=$(find -L "$D" -name 'cleanup-queue.ts' -o -name 'cleanup-queue.js' -path '*esm*' | head -1); cat "$F"
L=$(find -L "$D" -name 'lifecycle.ts' -path '*collection*' | head -1); cat "$L"
exit 0
