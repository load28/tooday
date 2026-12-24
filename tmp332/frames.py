import sys,collections
def load(p):
    d=collections.OrderedDict()
    for l in open(p):
        n,h=l.rstrip('\n').split('\t',1); d.setdefault(n,[]).append(h)
    return d
R=[load(p) for p in sys.argv[1:]]
names=list(R[0])
print('화면 테스트',len(names),'그린 화면',[sum(len(v) for v in r.values()) for r in R],[len(r) for r in R])
for i,j,t in [(0,1,'OLD-OLD'),(0,2,'OLD-NEW'),(1,3,'OLD-NEW'),(2,3,'NEW-NEW')]:
    bad=[n for n in names if R[i].get(n)!=R[j].get(n)]
    sets=[n for n in names if set(R[i].get(n,[]))!=set(R[j].get(n,[]))]
    print(t,'차례까지 다른 테스트',len(bad),'본 화면이 다른 테스트',len(sets),bad[:4])
    for n in sets[:3]:
        a,b=R[i].get(n,[]),R[j].get(n,[])
        for x in [x for x in a if x not in b][:2]: print('   앞에만',n[:60],x[:700])
        for x in [x for x in b if x not in a][:2]: print('   뒤에만',n[:60],x[:700])
