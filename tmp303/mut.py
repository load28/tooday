import re,subprocess
E='apps/web/src/features/insights/evidence-charts.tsx'; B='apps/bff/src/modules/task/diagnosis.ts'
W=[('타입','cd apps/web && bunx --no-install tsc --noEmit --incremental --tsBuildInfoFile /tmp/w.info'),('웹 테스트','cd apps/web && timeout 120 bunx --no-install vitest run src/features/insights')]
X=[('타입','cd apps/bff && bunx --no-install tsc --noEmit --incremental --tsBuildInfoFile /tmp/b.info'),('BFF 테스트','cd apps/bff && bun test src/modules/task/insights.test.ts')]
def go(name,p,cmds,f):
    s=open(p).read(); n=f(s)
    if n==s and name!='기준': print('NOTFOUND',name,flush=True); return
    open(p,'w').write(n); out=[]; d=''
    for k,c in cmds:
        r=subprocess.run(c,shell=True,capture_output=True,text=True); t=r.stdout+r.stderr; out.append(k+('=빨강' if r.returncode else '=초록'))
        d+=' '.join(sorted(set(re.findall(r'FAIL .*|error TS\d+',t))))[:260]
        if name=='기준' and r.returncode: print(t[-2500:])
    open(p,'w').write(s); print(name,'|',' '.join(out),'|',d,flush=True)
r=lambda a,b:(lambda s:s.replace(a,b,1))
go('기준',E,W,lambda s:s)
for n,a,b in [('차트 bucket을 bestBucket으로','params.bucket','params.bestBucket'),('차트 weekday를 rate로','params.weekday','params.rate'),('차트 weekday를 overallRate로','params.weekday','params.overallRate'),('시간대 강조를 거꾸로','weakBucket === row.bucket','weakBucket !== row.bucket'),('요일 강조를 거꾸로','weakWeekday === row.weekday','weakWeekday !== row.weekday'),('막대의 강조색을 뺌',"tone={row.weak ? 'danger' : 'primary'}",'tone="primary"'),('모든 막대를 강조',"tone={row.weak ? 'danger' : 'primary'}",'tone="danger"')]:
    go(n,E,W,r(a,b))
go('기준',B,X,lambda s:s)
s=open(B).read()
for m in re.finditer(r"kind: '(\w+)'[^;]*?params: \{ [^}]*(?= \})",s):
    go(f'BFF {m.group(1)}에 없는 값을 더 실음',B,X,lambda t,e=m.end():t[:e]+', extra: 1'+t[e:])
