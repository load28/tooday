import re,subprocess,sys,time
tree,part=sys.argv[1],sys.argv[2]; new=tree=='new'
B='apps/bff/src/modules/task/diagnosis.ts'; W='apps/web/src/features/insights/insight-text.ts'; S='packages/shared/src/task.ts'
E='apps/web/src/features/insights/evidence-charts.tsx'; L='apps/web/src/features/insights/diagnosis-list.tsx'
TB='cd apps/bff && bunx --no-install tsc --noEmit --incremental --tsBuildInfoFile /tmp/b.info'
TW='cd apps/web && bunx --no-install tsc --noEmit --incremental --tsBuildInfoFile /tmp/w.info'
TS='cd packages/shared && bunx --no-install tsc --noEmit'
XB='cd apps/bff && bun test src/modules/task/insights.test.ts'
XW='cd apps/web && timeout 120 bunx --no-install vitest run src/features/insights'
XS='cd packages/shared && bun test src/task.test.ts'
def run(name,cmds,show=False):
    out=[]; detail=''
    for k,c in cmds:
        r=subprocess.run(c,shell=True,capture_output=True,text=True); t=r.stdout+r.stderr
        out.append(k+('=빨강' if r.returncode else '=초록'))
        if r.returncode: detail+=' '.join(sorted(set(re.findall(r'[\w./-]+\.tsx?\(\d+,\d+\): error TS\d+',t)))[:6])+' '+' '.join(re.findall(r'^\(fail\) .*|^ *FAIL .*',t,re.M)[:3])
        if name=='기준' and r.returncode: print(t[-3000:])
    print(name,'|',' '.join(out),'|',detail[:330],flush=True)
def edit(name,p,cmds,f):
    s=open(p).read(); n=f(s)
    if n==s: print('NOTFOUND',name,flush=True); return
    open(p,'w').write(n)
    try: run(name,cmds)
    finally: open(p,'w').write(s)
def bff_params():
    s=open(B).read(); res=[]
    for m in re.finditer(r"kind: '(\w+)'[^;]*?params: \{ ([^}]*) \}",s): 
        entries=[e.strip() for e in m.group(2).split(',')]
        res.append((m.group(1),m.start(2),m.end(2),entries))
    return res
cb=[('타입',TB)] if new else [('타입',TB),('BFF 테스트',XB)]
cw=[('타입',TW)] if new else [('타입',TW),('웹 테스트',XW)]
if part=='bff':
    run('기준',[('타입',TB),('BFF 테스트',XB)])
    for kind,a,b,es in bff_params():
        for i,e in enumerate(es):
            key,val=(e.split(':',1)+[e])[:2] if ':' in e else (e,e); key,val=key.strip(),val.strip()
            def put(x): return lambda s:s[:a]+', '.join(x)+s[b:]
            edit(f'BFF {kind}.{key} 이름을 틀림',B,cb,put(es[:i]+[f'{key}X: {val}']+es[i+1:]))
            if new:
                edit(f'BFF {kind}.{key} 빠뜨림',B,cb,put(es[:i]+es[i+1:]))
                bad='1' if key in('projectId','name') else f'String({val})'
                edit(f'BFF {kind}.{key} 다른 타입',B,cb,put(es[:i]+[f'{key}: {bad}']+es[i+1:]))
    if new:
        for n,x,y in [('overload','overloadRate, normalRate, days','overloadRate: normalRate, normalRate: overloadRate, days'),('weakTime 비율','rate, overallRate, bestBucket','rate: overallRate, overallRate: rate, bestBucket'),('weakTime 시간대','bucket: worst.bucket, rate, overallRate, bestBucket: best.bucket','bucket: best.bucket, rate, overallRate, bestBucket: worst.bucket'),('weakWeekday','rate: worst.completionRate, overallRate }','rate: overallRate, overallRate: worst.completionRate }'),('longTask','longRate, shortRate } }','longRate: shortRate, shortRate: longRate } }')]:
            edit(f'BFF {n} 같은 타입끼리 맞바꿈',B,[('타입',TB),('BFF 테스트',XB)],lambda s:s.replace(x,y,1))
if part=='web':
    run('기준',[('타입',TW),('웹 테스트',XW)])
    for p in (W,E,L):
        s=open(p).read(); kind='-'
        pat=r"params\.(\w+)|const \{ (minutes) \} = params" if new else r"params\.(\w+)|\(params, '(\w+)'\)"
        for m in re.finditer(pat,s):
            ks=re.findall(r"(?:case|kind ===) '(\w+)'",s[:m.start()]); kind=ks[-1] if ks else '-'
            key=m.group(1) or m.group(2); g=1 if m.group(1) else 2
            line=s[:m.start()].count('\n')+1
            other='delta' if kind=='overdue' else 'count'
            def sub(x):
                if new and g==2: return lambda t:t[:m.start()]+f'const {{ {x}: minutes }} = params'+t[m.end():]
                return lambda t:t[:m.start(g)]+x+t[m.end(g):]
            f=p.split('/')[-1]
            edit(f'웹 {f}:{line} {kind}.{key} 이름을 틀림',p,cw,sub(key+'X'))
            if new: edit(f'웹 {f}:{line} {kind}.{key} 다른 종류의 이름 {other}',p,cw,sub(other))
    if new:
        both=[('타입',TW),('웹 테스트',XW)]
        def swap(kind,x,y):
            def f(s):
                a=s.index(f"case '{kind}'"); b=s.find("    case '",a+5); b=len(s) if b<0 else b
                return s[:a]+re.sub(r'params\.(%s|%s)\b'%(x,y),lambda m:'params.'+(y if m.group(1)==x else x),s[a:b])+s[b:]
            return f
        for k,x,y in [('overload','overloadRate','normalRate'),('overload','thresholdHours','days'),('weakTime','rate','overallRate'),('weakTime','bucket','bestBucket'),('weakWeekday','rate','overallRate'),('longTask','longRate','shortRate')]:
            edit(f'웹 {k} {x}와 {y}를 맞바꿈',W,both,swap(k,x,y))
        edit('웹 %p의 부호를 그대로',W,both,lambda s:s.replace('Math.round(Math.abs(delta))','Math.round(delta)'))
        edit('웹 프로젝트 id 대신 이름으로 상세를 엶',L,both,lambda s:s.replace('onOpenProject(insight.params.projectId)','onOpenProject(insight.params.name)'))
if part=='schema':
    c=[('공용 타입',TS),('BFF 타입',TB),('웹 타입',TW),('공용 테스트',XS)]
    run('기준',c)
    s=open(S).read()
    edit('종류를 더함',S,c,lambda s:s.replace("  insightOf('declining'","  insightOf('newKind', { delta: v.number() }),\n  insightOf('declining'"))
    for k in re.findall(r"  insightOf\('(\w+)'",s):
        edit(f'스키마에서 {k}를 뺌',S,c,lambda s:re.sub(r"  insightOf\('%s'.*\n"%k,'',s))
        edit(f'{k}의 params를 아무 이름이나 받게',S,c,lambda s:re.sub(r"  insightOf\('%s'.*\n"%k,"  v.object({ kind: v.literal('%s'), severity: v.picklist(['critical', 'warning', 'positive']), params: v.record(v.string(), v.union([v.string(), v.number()])) }),\n"%k,s))
    R='const ratio = v.pipe(v.number(), v.minValue(0), v.maxValue(1));'
    for n,x in [('범위를 없앰','const ratio = v.number();'),('위쪽만 없앰','const ratio = v.pipe(v.number(), v.minValue(0));'),('아래쪽만 없앰','const ratio = v.pipe(v.number(), v.maxValue(1));'),('0을 거부','const ratio = v.pipe(v.number(), v.gtValue(0), v.maxValue(1));'),('1을 거부','const ratio = v.pipe(v.number(), v.minValue(0), v.ltValue(1));')]:
        edit('비율 '+n,S,c,lambda s:s.replace(R,x))
    edit('시간대를 아무 글자나',S,c,lambda s:s.replace('bucket: timeBucket, rate: ratio','bucket: v.string(), rate: ratio'))
