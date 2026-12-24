cd apps/bff; T=src/modules/task/ports.ts; S=../../packages/shared/src/sync.ts
t() { bunx --no-install tsc --noEmit > /tmp/t; grep -c "error TS" /tmp/t; grep "sync-reader.test" /tmp/t | cut -c1-200; }
echo "## 그대로"; t
sed -i 's/^export interface TaskSyncReader {/&\n  extra(): Promise<void>;/' $T; echo "## 새 메서드"; t; git checkout -q $T
sed -i "s/^  v.object({ kind: v.literal('projects') }),/&\n  v.object({ kind: v.literal('extra') }),/" $S; echo "## 새 범위"; t; git checkout -q $S
