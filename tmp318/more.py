import re,subprocess,sys
B='apps/bff/src/modules/task/diagnosis.ts'; W='apps/web/src/features/insights/insight-text.ts'; S='packages/shared/src/task.ts'
E='apps/web/src/features/insights/evidence-charts.tsx'; L='apps/web/src/features/insights/diagnosis-list.tsx'
TB=('BFF타입','cd apps/bff && bunx --no-install tsc --noEmit --incremental --tsBuildInfoFile /tmp/b.info')
TW=('웹타입','cd apps/web && bunx --no-install tsc --noEmit --incremental --tsBuildInfoFile /tmp/w.info')
TS=('공용타입','cd packages/shared && bunx --no-install tsc --noEmit')
XB=('BFF테스트','cd apps/bff && bun test src/modules/task/insights.test.ts')
XW=('웹테스트','cd apps/web && timeout 120 bunx --no-install vitest run src/features/insights')
XS=('공용테스트','cd packages/shared && bun test src/task.test.ts')
def run(name,cmds):
    out=[];d=''
    for k,c in cmds:
        r=subprocess.run(c,shell=True,capture_output=True,text=True);t=r.stdout+r.stderr
        out.append(k+('=빨강' if r.returncode else '=초록'))
        if r.returncode: d+=' '.join(sorted({f.split('/')[-1]+':'+e for f,e in re.findall(r'([\w./-]+\.tsx?)\(\d+,\d+\): error (TS\d+)',t)}))[:260]+' '+' '.join(re.findall(r'^\(fail\) .*|^ *FAIL .*',t,re.M)[:2])[:160]+' '
        if name=='기준' and r.returncode: print(t[-2500:])
    print('살아남음' if all('초록' in o for o in out) else '잡음','|',name,'|',' '.join(out),'|',d,flush=True)
def edit(name,p,cmds,f):
    s=open(p).read();n=f(s)
    if n==s: print('NOTFOUND',name,flush=True);return
    open(p,'w').write(n)
    try: run(name,cmds)
    finally: open(p,'w').write(s)
rep=lambda x,y:(lambda s:s.replace(x,y,1))
if sys.argv[1] in ('same','marks'):
    w=[TW,XW]; b=[TB,XB]
    if sys.argv[1]=='marks':
        import shutil; shutil.copy('tmp318/marks.test.tsx','apps/web/src/features/insights/marks.test.tsx')
    run('기준',w+b)
    for n,x,y in [('차트 시간대: bucket 대신 bestBucket',"?.params.bucket;","?.params.bestBucket;"),('차트 요일: weekday 대신 rate',"?.params.weekday;","?.params.rate;"),
      ('차트 요일: weekday 대신 overallRate',"?.params.weekday;","?.params.overallRate;"),
      ('차트 시간대 강조 없음','weak: weakBucket === row.bucket','weak: false'),('차트 요일 강조 없음','weak: weakWeekday === row.weekday','weak: false'),
      ('차트 시간대 강조 거꾸로','weak: weakBucket === row.bucket','weak: weakBucket !== row.bucket'),('차트 요일 강조 거꾸로','weak: weakWeekday === row.weekday','weak: weakWeekday !== row.weekday'),
      ('차트 시간대 다른 종류를 찾음',"insight.kind === 'weakTime'","insight.kind === 'weakWeekday'"),('차트 요일 다른 종류를 찾음',"insight.kind === 'weakWeekday'","insight.kind === 'weakTime'")]:
        edit(n,E,w,rep(x,y))
    if sys.argv[1]=='marks': sys.exit()
    edit('목록: overdue와 stalledProject 뒤바꿈',L,w,lambda s:s.replace("insight.kind === 'stalledProject'","insight.kind === 'weakTime'"))
    edit('목록: 프로젝트 카드를 누를 수 없게',L,w,rep("() => onOpenProject(insight.params.projectId)","undefined"))
    for n,x,y in [('improving과 declining 문구 뒤바꿈',"k.improving.title","k.declining.title"),('요일 0→1',"weekdayKey(params.weekday)","weekdayKey(params.weekday + 1)"),('비율을 두 번 안 곱함',"toPercent(params.rate) }),\n        action: k.stalled","Math.round(params.rate) }),\n        action: k.stalled")]:
        edit('문구 '+n,W,w,rep(x,y))
    edit('BFF stalledProject id와 이름 뒤바꿈',B,b,rep('projectId: worst.projectId, name: worst.name','projectId: worst.name, name: worst.projectId'))
    edit('BFF overload 시간과 날수 뒤바꿈',B,b,rep('thresholdHours: OVERLOAD_MINUTES / 60, overloadRate, normalRate, days: overloadDays.length','thresholdHours: overloadDays.length, overloadRate, normalRate, days: OVERLOAD_MINUTES / 60'))
    edit('BFF weakWeekday 요일 대신 개수',B,b,rep('weekday: worst.weekday','weekday: worst.plannedCount'))
    edit('BFF delta 부호 뒤집음',B,b,rep("kind: 'improving', severity: 'positive', params: { delta }","kind: 'improving', severity: 'positive', params: { delta: -delta }"))
    s=open(B).read()
    for k in re.findall(r"kind: '(\w+)',\s*severity: '",s):
        edit(f'BFF {k} severity 바꿈',B,b,lambda s:re.sub(r"(kind: '%s',\s*severity: ')\w+"%k,r"\1critical",s))
        o='improving' if k=='declining' else 'declining'
        edit(f'BFF {k} 규칙이 {o}라고 답함',B,[TB],lambda s:re.sub(r"kind: '%s'(,\s*severity)"%k,r"kind: '%s'\1"%o,s))
if sys.argv[1]=='schema':
    c=[TB,TW]; full=[TB,TW,TS,XS,XB,XW]
    run('기준',full)
    s0=open(S).read()
    for m in re.finditer(r"  insightOf\('(\w+)', \{ ([^}]*) \}\),\n",s0):
        if len(sys.argv)>2 and m.group(1) not in sys.argv[2:]: continue
        kind,es=m.group(1),[e.strip() for e in m.group(2).split(',')]
        def put(x): return lambda s:s[:m.start(2)]+', '.join(x)+s[m.end(2):]
        for i,e in enumerate(es):
            key,val=(e.split(':',1) if ':' in e else (e,e)); val=val.strip()
            edit(f'스키마 {kind}.{key} 뺌',S,c,put(es[:i]+es[i+1:]))
            edit(f'스키마 {kind}.{key} 이름 바꿈',S,c,put(es[:i]+[f'{key}X: {val}']+es[i+1:]))
            other='v.number()' if val in('v.string()','timeBucket') else 'v.string()'
            edit(f'스키마 {kind}.{key} 타입 바꿈',S,c,put(es[:i]+[f'{key}: {other}']+es[i+1:]))
        edit(f'스키마 {kind}에 값을 더함',S,c,put(es+['extra: v.number()']))
        edit(f'스키마 {kind} 종류 이름 바꿈',S,c,rep(f"insightOf('{kind}'",f"insightOf('{kind}X'"))
    if len(sys.argv)>2 and 'rest' not in sys.argv: sys.exit()
    for k in ('overload','weakTime','weakWeekday','longTask','stalledProject','improving','declining','overdue'):
        edit(f'BFF {k}가 계약에 없는 값을 더 실음',B,[TB,XB],lambda s:re.sub(r"(kind: '%s'[^;]*?params: \{ )"%k,r'\1extra: 1, ',s))
    edit('시간대를 더함',S,c,rep("'evening'] as const","'evening', 'night'] as const"))
    edit('시간대를 뺌',S,c,rep("'dawn', 'morning', 'afternoon'","'morning', 'afternoon'"))
    edit('비율 자리에 null을 받음',S,c,rep('bucket: timeBucket, rate: ratio','bucket: timeBucket, rate'))
    for n,x,y in [('요일 범위를 넓힘','v.maxValue(6)','v.maxValue(60)'),('개수를 아무 숫자나',"insightOf('overdue', { count: int0 })","insightOf('overdue', { count: v.number() })"),('params를 strict 아닌 loose로','params: v.object(params)','params: v.looseObject(params)')]:
        edit(n,S,full,rep(x,y))
