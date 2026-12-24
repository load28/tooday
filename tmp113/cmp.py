import re,glob
from collections import Counter
D='apps/bff/src/modules/task/adapters/';new=[D+f for f in ('create.test.ts','projects.test.ts','tasks.test.ts','sync-reader.test.ts','sql/create-row.test.ts','sql/tasks.test.ts','sql/delta-page.test.ts')]
def its(t):
    ls=t.split('\n');o=[]
    for i,l in enumerate(ls):
        m=re.match(r'( *)(it|it\.each)\(',l)
        if m:
            j=next(k for k in range(i+1,len(ls)) if re.match(re.escape(m[1])+r'\}\);$',ls[k]))
            o.append(re.sub(r'\s+|,(?=\s*[)\]}])','','\n'.join(ls[i:j+1])))
    return o
r=lambda p:open(p).read()
old=its(r('/tmp/old.ts'));nw=[x for f in new for x in its(r(f))]
print('## it 블록',len(old),len(nw),'같음',sorted(old)==sorted(nw))
sq=lambda t:[x for x in (re.sub(r'\s','',l) for l in t.split('\n')) if x and not x.startswith('import')]
A=Counter(sq(r('/tmp/old.ts')));B=Counter(x for f in new+[D+'stores.fixture.ts'] for x in sq(r(f)))
print('## 옛에만',dict(A-B));print('## 새에만',dict(B-A))
