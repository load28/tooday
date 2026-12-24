T=apps/bff/src/modules/task/adapters/sql/sync-reader.test.ts; P=apps/bff/src/modules/task/ports.ts; S=packages/shared/src/sync.ts
export NO_COLOR=1
tc(){ (cd apps/bff && bunx --no-install tsc --noEmit 2>&1 | grep -E "^src.*error" | cut -c1-260); }
add_method(){ sed -i "s/^  changes(input: ListChangesInput): Promise<SyncChangesResponse>;/&\n  extra(userId: string): Promise<TaskRangeResponse>;/" $P; }
add_scope(){ sed -i "s/^  v.object({ kind: v.literal('projects') }),/&\n  v.object({ kind: v.literal('extra') }),/" $S; }
reset(){ git checkout -q -- $P $S; }
echo "## [지금 테스트] 메서드 더함"; add_method; tc; reset
echo "## [지금 테스트] 범위 더함"; add_scope; tc; reset
cp $T /tmp/orig; cp tmp341/typed.txt $T
echo "## [타입으로 묶음] 그대로"; tc; bunx --no-install biome check $T 2>&1 | tail -25
(cd apps/bff && bun test src/modules/task/adapters/sql/sync-reader.test.ts 2>&1 | grep -E 'pass|fail')
echo "## [타입으로 묶음] 메서드 더함"; add_method; tc; reset
echo "## [타입으로 묶음] 범위 더함"; add_scope; tc; reset
cp /tmp/orig $T; echo "## end"
