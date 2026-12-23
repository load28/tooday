D=$(find node_modules apps/web/node_modules -maxdepth 4 -path '*@tanstack/db/src' | head -1); echo "SRC $D"
grep -rlE 'static (instance|#?instance)|getInstance' "$D"
for f in $(grep -rlE 'getInstance' "$D" | head -1); do cat "$(dirname $f)/cleanup-queue.ts" 2>/dev/null; done
grep -rn 'cleanup-queue\|CleanupQueue' "$D" | head -20
