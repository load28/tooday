import collections,re
def load(v,r):
    d=collections.defaultdict(list)
    for l in open(f'/tmp/f-{v}{r}'):
        n,h=l.rstrip('\n').split('\t',1); d[n].append(re.sub(r'_r_\w+?_','_id_',h))
    return d
R={v:[load(v,r) for r in range(1,9)] for v in ('old','new')}
names=sorted({n for v in R.values() for d in v for n in d})
def union(v,n): return set().union(*[set(d[n]) for d in R[v]])
def always(v,n): return set.intersection(*[set(d[n]) for d in R[v]])
print('테스트',len(names),'본 화면 가짓수 old/new',sum(len(union('old',n)) for n in names),sum(len(union('new',n)) for n in names),'늘 보이는 것',sum(len(always('old',n)) for n in names),sum(len(always('new',n)) for n in names))
for a,b in (('old','new'),('new','old')):
    print(f'{a}에서 늘 보이는데 {b}에서 한 번도 안 보인 것',sum(len(always(a,n)-union(b,n)) for n in names),f'| {a}에서 한 번이라도 보이고 {b}에서 한 번도 안 보인 것',sum(len(union(a,n)-union(b,n)) for n in names))
    for n in names:
        for h in union(a,n)-union(b,n):
            c=sum(h in d[n] for d in R[a]); print('  ',a,'만',f'{c}/8',n[-70:],re.sub(r' (class|style|d|xmlns|viewBox)="[^"]*"','',h)[:300])
