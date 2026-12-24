
from collections import Counter
def rd(p):
    d={}
    for l in open(p):
        f=l.rstrip("\n").split("\t"); d[(f[0],f[1])]=f
    return d
new,main,no=rd('/tmp/new.all'),rd('/tmp/main.all'),rd('/tmp/nosave.all')
SAVE={'첫 답','둘째','둘째 답'}
def bare(f): return (f[0],f[2],'>'.join(t for t in f[3].split('>') if t not in SAVE))
nos={bare(f) for f in no.values()}
c=Counter(); ex=Counter()
for k,f in new.items():
    w='둘 다' if k in main else 'PR만'
    if k not in main: w+=' (저장 없는 main에도 있음)' if bare(f) in nos else ' (저장 없는 main엔 없음)'
    c[(f[0],w)]+=1
    if 'PR만' in w and '엔 없음' in w:
        ex[(f[0],f[2])]+=1
        if ex[(f[0],f[2])]<=3: print('## 예', ' | '.join(f)[:700])
for k,f in main.items():
    if k not in new: c[(f[0],'main만')]+=1
print('## 합',dict(('/'.join(k),v) for k,v in sorted(c.items())))
print('## PR만',{'/'.join(k):v for k,v in ex.items()})
