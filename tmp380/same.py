import re
files=['modules/auth/adapters/redis.ts','modules/auth/session-cutoff-cache/redis-cache.ts','platform/rate-limit/redis.ts','platform/sse-slots.ts']
norm=lambda s:re.sub(r'\s+',' ',s).strip()
for f in files:
    o=open('/tmp/o/'+f).read(); n=open('/home/user/tooday/apps/bff/src/'+f).read()
    O=dict(re.findall(r'const (\w+) = redisScript\(`(.*?)`\);',o,re.S))
    N={m[0]:m[1:] for m in re.findall(r'const (\w+) = redisScript\(\{\s*keys: \[(.*?)\],\s*args: \[(.*?)\],\s*lua: `(.*?)`,\s*\}\);',n,re.S)}
    assert O.keys()==N.keys(),(O.keys(),N.keys())
    for k in O:
        ks,ar,lua=N[k]; names={}
        for t,l in (('KEYS',ks),('ARGV',ar)):
            for i,x in enumerate(re.findall(r"'(\w+)'",l)): names[x]=f'{t}[{i+1}]'
        old=O[k]
        # 옛 것의 별명 풀기
        for t in('KEYS','ARGV'):
            m=re.search(r'local ([\w, ]+) = unpack\('+t+r'\)\n',old)
            if m:
                for i,x in enumerate(m[1].split(', ')):
                    assert names[x]==f'{t}[{i+1}]',(k,x)
                old=old.replace(m[0],'')
                same=True
            else: same=False
        def res(s): 
            for x,v in names.items(): s=re.sub(r'(?<![\w.])'+x+r'(?!\w)(?! = )',v,s)
            return norm(s)
        a,b=res(old),res(lua)
        if k=='WRITE_SCRIPT':
            a=a.replace("local new = ARGV[1] ","").replace("new ~=","ARGV[1] ~=").replace("tonumber(new)","tonumber(ARGV[1])").replace(", new,",", ARGV[1],")
        print(f,k,'같음' if a==b else 'DIFF')
        if a!=b: print(a);print(b)
