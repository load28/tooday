import subprocess,sys
new=sys.argv[1]=='new'
B='apps/bff/src/modules/task/diagnosis.ts'; W='apps/web/src/features/insights/insight-text.ts'; S='packages/shared/src/task.ts'; E='apps/web/src/features/insights/evidence-charts.tsx'; L='apps/web/src/features/insights/diagnosis-list.tsx'
def w(old,fresh): return fresh if new else old
M=[('기준(그대로)',B,'kind','kind'),
('BFF가 이름을 틀림: best',B,'bestBucket: best.bucket','best: best.bucket'),
('BFF가 하나를 빠뜨림: normalRate',B,'overloadRate, normalRate, days: overloadDays','overloadRate, days: overloadDays'),
('BFF가 요일 대신 완료율',B,'weekday: worst.weekday','weekday: String(worst.weekday)'),
('웹이 이름을 틀림: longrate',W,w("'longRate'",'params.longRate'),w("'longrate'",'params.longrate')),
('웹이 다른 종류의 이름을 씀',W,w("pct(params, 'rate') }),\n        action: k.stalledProject",'toPercent(params.rate) }),\n        action: k.stalledProject'),w("pct(params, 'overallRate') }),\n        action: k.stalledProject",'toPercent(params.overallRate) }),\n        action: k.stalledProject')),
('웹이 두 비율을 맞바꿈',W,w("rate: pct(params, 'longRate')",'rate: toPercent(params.longRate)'),w("rate: pct(params, 'shortRate')",'rate: toPercent(params.shortRate)')),
('웹 차트가 이름을 틀림',E,'params.weekday','params.day'),
('웹이 부호를 그대로',W,'Math.round(Math.abs(','Math.round((')]
if new: M+=[
('종류를 더하고 웹·BFF를 안 고침',S,"  insightOf('declining', { delta: v.number() }),","  insightOf('declining', { delta: v.number() }),\n  insightOf('newKind', { delta: v.number() }),"),
('종류 하나를 뺌',S,"  insightOf('improving', { delta: v.number() }),\n",""),
('비율의 범위를 없앰',S,'const ratio = v.pipe(v.number(), v.minValue(0), v.maxValue(1));','const ratio = v.number();'),
('시간대를 아무 글자나',S,'bucket: timeBucket, rate: ratio','bucket: v.string(), rate: ratio'),
('상세로 가는 프로젝트 id를 이름으로',L,'onOpenProject(insight.params.projectId)','onOpenProject(insight.params.name)'),
]
C=[('타입','timeout 200 bun run typecheck'),('shared','cd packages/shared && bun test src/task.test.ts'),('bff','cd apps/bff && bun test src/modules/task/insights.test.ts'),('웹','cd apps/web && timeout 100 bunx --no-install vitest run src/features/insights')]
for n,p,a,b in M:
    s=open(p).read()
    if a not in s: print('NOTFOUND',n,flush=True); continue
    open(p,'w').write(s.replace(a,b,1)); out=[]
    for k,c in C:
        r=subprocess.run(c,shell=True,capture_output=True,text=True); out.append(k+('=빨강' if r.returncode else '=초록'))
        if n.startswith('기준') and r.returncode: print((r.stdout+r.stderr)[-1500:])
    open(p,'w').write(s); print(n,'|',' '.join(out),flush=True)
