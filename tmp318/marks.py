import subprocess,re
E='apps/web/src/features/insights/evidence-charts.tsx'
def run(n):
    o=[]
    for k,c in [('타입','bunx --no-install tsc --noEmit --incremental --tsBuildInfoFile /tmp/w.info'),('화면 테스트','bunx --no-install vitest run src/features/insights/insights-view.test.tsx')]:
        r=subprocess.run(c,shell=True,capture_output=True,text=True,cwd='apps/web'); f=re.findall(r'FAIL .*',r.stdout+r.stderr)
        o.append(k+('=빨강' if r.returncode else '=초록')+(' '+f[0][-60:] if f else ''))
    print(n,'|',' | '.join(o),flush=True)
run('기준'); s=open(E).read()
for n,x,y in [('bestBucket','?.params.bucket;','?.params.bestBucket;'),('rate','?.params.weekday;','?.params.rate;'),('overallRate','?.params.weekday;','?.params.overallRate;'),('시간대 거꾸로','weak: weakBucket === row.bucket','weak: weakBucket !== row.bucket'),('요일 거꾸로','weak: weakWeekday === row.weekday','weak: weakWeekday !== row.weekday'),('요일 하나 밀림','weak: weakWeekday === row.weekday','weak: weakWeekday === row.weekday + 1'),('막대 색만 뺌',"<ProgressBar value={row.rate ?? 0} tone={row.weak ? 'danger' : 'primary'} />",'<ProgressBar value={row.rate ?? 0} tone="primary" />'),('이름 색만 뺌',"tone={row.weak ? 'danger' : 'secondary'}",'tone="secondary"')]:
    assert x in s,n
    open(E,'w').write(s.replace(x,y)); run(n); open(E,'w').write(s)
