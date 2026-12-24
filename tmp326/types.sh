cd apps/bff; T=src/modules/task/ports.ts; S=../../packages/shared/src/sync.ts
t() { bunx --no-install tsc --noEmit 2>&1 | grep -E "error" | cut -c1-260 | head -12; }
echo "## 그대로"; t
sed -i 's/^export interface TaskSyncReader {/&\n  extra(): Promise<void>;/' $T; echo "## 새 메서드"; t; git checkout -q $T
sed -i "s/^  v.object({ kind: v.literal('projects') }),/&\n  v.object({ kind: v.literal('extra') }),/" $S; echo "## 새 범위"; t; git checkout -q $S
