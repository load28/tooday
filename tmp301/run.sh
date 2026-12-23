set -uo pipefail
D=apps/web/src/entities/task; T=apps/web/src/tmp301
mkdir -p $T/old $T/swapped; cp $D/{aggregates,server-cache,summaries}.ts $T/old/; cp $D/server-cache.ts $T/swapped/; cp tmp301/m.test.ts.txt $T/m.test.ts
sed -i "/if (initial) queryClient.setQueryData/d; s/^        schema: projectSummarySchema,/        initialData: initial,\n&/" $T/old/summaries.ts
sed -i -E "s#'@/entities/task/(summaries|aggregates)'#'@/tmp301/old/\1'#" $T/old/aggregates.ts $T/old/server-cache.ts
python3 - <<'P'
p='apps/web/src/tmp301/swapped/server-cache.ts'; s=open(p).read()
a="      await db.cleanup();\n      scopes.clear();\n      aggregates.clear();"; assert s.count(a)==1
open(p,'w').write(s.replace(a,"      aggregates.clear();\n      await db.cleanup();\n      scopes.clear();"))
P
(cd apps/web; bunx --no-install vitest run --environment jsdom src/tmp301/m.test.ts 2>&1 | grep -E '^##|Tests|Error:' )
rm -rf $T
t() { (cd apps/web; bunx --no-install vitest run "$@" > /tmp/o 2>&1; echo "##T exit $? $(grep -E 'Tests ' /tmp/o)"; grep -E '^ FAIL' /tmp/o | sort -u | cut -c1-200); }
echo '##all'; t; bunx --no-install biome check . | tail -5; bun run typecheck > /tmp/tc 2>&1; echo "##tc $?"
S=$D/summaries.ts
echo '##mut length'; sed -i 's/if (initial) queryClient/if (initial?.length) queryClient/' $S; t src/entities/task; git checkout $S
echo '##mut swapped'; python3 - <<'P'
p='apps/web/src/entities/task/server-cache.ts'; s=open(p).read()
a="      await db.cleanup();\n      scopes.clear();\n      aggregates.clear();"
open(p,'w').write(s.replace(a,"      aggregates.clear();\n      await db.cleanup();\n      scopes.clear();"))
P
t src; git checkout $D
F=$(find -L node_modules/.bun -maxdepth 6 -path '*@tanstack/query-db-collection/src/query.ts' | head -1); echo "=====dbc $F"; grep -n "removed" $F; awk '/getQueryCache\(\).subscribe/{c=60} c-->0' $F; grep -n -A45 "cleanupQueryInternal\b\|const cleanupQuery" $F | head -120
