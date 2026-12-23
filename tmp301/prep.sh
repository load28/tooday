set -euo pipefail
D=apps/web/src/entities/task
T=apps/web/src/tmp301
mkdir -p $T/old
cp $D/aggregates.ts $D/server-cache.ts $D/summaries.ts $T/old/
python3 - <<'P'
import re
b='apps/web/src/tmp301/old/'
s=open(b+'summaries.ts').read()
new="  if (initial) queryClient.setQueryData(queryKey, initial);\n"
assert new in s
s=s.replace(new,'').replace("        schema: projectSummarySchema,","        initialData: initial,\n        schema: projectSummarySchema,",1)
open(b+'summaries.ts','w').write(s)
for f in ('aggregates.ts','server-cache.ts'):
    t=open(b+f).read()
    t=re.sub(r"'@/entities/task/(summaries|aggregates)'",r"'@/tmp301/old/\1'",t); open(b+f,'w').write(t)
P
diff $D/summaries.ts $T/old/summaries.ts || true
grep -n tmp301 $T/old/*.ts
cp tmp301/world.ts.txt $T/world.ts
cp tmp301/compare.test.ts.txt $T/compare.test.ts
