import json,sys,re,collections
a,b=[[json.loads(l) for l in open(f)] for f in sys.argv[1:3]]
ERR='로그아웃에 실패했어요'
strip=lambda h:re.sub(r'<(\w+) role="alert" ([^>]*>'+ERR+')',r'<\1 \2',h)
print('STATES',len(a),len(b),'distinct html',len({x['html'] for x in b}))
same=diff=role=0;first=None
for x,y in zip(a,b):
    if x==y: same+=1; continue
    y2=dict(y,html=strip(y['html'])); x2=dict(x)
    if y2==x2: role+=1
    else:
        diff+=1; first=first or (x,y)
print('RESULT same',same,'role-only',role,'other',diff)
print('logout-error states',sum(ERR in x['html'] for x in a))
for k,v in sorted(collections.Counter(x['state'] for x in b).items()): print('COVER',v,k)
print('OPS',dict(collections.Counter(x['op'] for x in b)))
print('CALLS',dict(collections.Counter(c.split('(')[0] for s in {x['seed']:x for x in b}.values() for c in s['calls'])))
if first:
    x,y=first
    for k in x:
        if x[k]!=y[k]: print('FIRST',x['seed'],x['op'],k,str(x[k])[:300],'=>',str(y[k])[:300])
