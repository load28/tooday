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
F=$(find -L node_modules/.bun -maxdepth 6 -path '*@tanstack/query-db-collection/src/query.ts' | head -1); echo "=====dbc"; cat $F
G=$(find -L node_modules/.bun -maxdepth 6 -path '*@tanstack/query-core/src/queryCache.ts' | head -1); echo "=====qc"; cat $G
C=$(find -L node_modules/.bun -maxdepth 6 -path '*@tanstack/db/package.json' | head -1); C=$(dirname $C)/src; echo "=====dbclient"; grep -rln "class DbClient" $C | xargs cat
echo "=====lifecycle"; cat $C/collection/lifecycle.ts
