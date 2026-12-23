import re,subprocess
E='apps/web/src/entities/task/'
M=[('인사이트 요청에 세션 신호만 넘김',E+'insights.ts',"transport.insights({ today, days }, combined)","transport.insights({ today, days }, signal)"),
('프로젝트 집계 요청에 세션 신호만 넘김',E+'summaries.ts',"transport.summaries(combined)","transport.summaries(signal)")]
def run(): return subprocess.run("cd apps/web && timeout 60 ./node_modules/.bin/vitest run src/entities/task/aggregate-retry.test.ts 2>&1",shell=True,capture_output=True,text=True)
r=run(); print('그대로', '통과' if r.returncode==0 else '실패')
for n,p,a,b in M:
    s=open(p).read(); assert s.count(a)==1,n; open(p,'w').write(s.replace(a,b))
    r=run(); open(p,'w').write(s)
    o=re.sub(r'\x1b\[[0-9;]*m','',r.stdout); print('잡음' if r.returncode else '살아남음',n,'|',' ## '.join(sorted({l.strip().split('(T298) > ')[-1][:40]+'@'+l.strip()[60:100] for l in o.splitlines() if l.strip().startswith('FAIL')})),flush=True)
