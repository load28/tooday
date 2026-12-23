import json,sys,collections
a,b=[[json.loads(l) for l in open(p)] for p in sys.argv[1:3]]
t=collections.Counter()
for i,(x,y) in enumerate(zip(a,b)):
    for k in sorted(set(x)|set(y)):
        if x.get(k)!=y.get(k):
            f=lambda v: 'none' if v is None else 'silent' if k=='logger' and all('{}' in v[m] and len(v[m])<12 for m in('info','warn','error')) else json.dumps(v)[:220]
            t[(k,f(x.get(k)),f(y.get(k)))]+=1
print('  calls',len(a),len(b),'keys',sorted(set().union(*map(set,b))))
for (k,o,n),c in t.most_common(6): print(f'  DIFF {c}x {k}: {o} -> {n}')
if not t: print('  SAME')
