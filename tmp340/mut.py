import re,subprocess,sys
W='apps/web/src/'
S=W+'app/trpc.ts';F=W+'entities/task/change-feed.ts';E=W+'app/task-events.ts';I=W+'app/idempotent-retry.ts';K=W+'shared/backoff.ts';A=W+'entities/task/aggregate-retry.ts'
SETUP='apps/web/vitest.setup.ts';CONF='apps/web/vite.config.ts'
Q='{ baseMs: 200, capMs: 2_000, withinMs: 5_000 }'
DIS='  if (res.ok || res.status === 401) discardRefreshKey();'
RET=[(S,'function settleRefresh(res: Response, requestedAt: number): boolean {','function settleRefresh(res: Response, requestedAt: number, retried: boolean): boolean {'),(S,'return settleRefresh(res, requestedAt);','return settleRefresh(res, requestedAt, superseded > 0);')]
T429='if (res.status === 429) throw';T500='if (res.status >= 500) throw'
M=[
('갱신 cap 60초',(S,Q,Q.replace('2_000','60_000'))),('갱신 cap 1.7초',(S,Q,Q.replace('2_000','1_700'))),('갱신 cap 2.002초',(S,Q,Q.replace('2_000','2_002'))),
('갱신 base 100',(S,Q,Q.replace('200,','100,'))),('갱신 base 202',(S,Q,Q.replace('200,','202,'))),('갱신 within 4초',(S,Q,Q.replace('5_000','4_000'))),('갱신 within 6초',(S,Q,Q.replace('5_000','6_000'))),
('409 뒤 200에서 시각 안 남김',*RET,(S,'  if (res.ok) {\n    markCookiesRenewed();','  if (res.ok) {\n    if (!retried) markCookiesRenewed();')),
('409 뒤 200에서 키 안 버림',*RET,(S,DIS,'  if ((res.ok && !retried) || res.status === 401) discardRefreshKey();')),
('409 뒤 401에서 키 안 버림',*RET,(S,DIS,'  if (res.ok || (res.status === 401 && !retried)) discardRefreshKey();')),
('409 뒤 403에서 키 버림',*RET,(S,DIS,'  if (res.ok || res.status === 401 || (res.status === 403 && retried)) discardRefreshKey();')),
('409 뒤 429에서 키 버림',*RET,(S,T429,'if (retried && res.status === 429) discardRefreshKey();\n  '+T429)),
('409 뒤 503에서 키 버림',*RET,(S,T500,'if (retried && res.status >= 500) discardRefreshKey();\n  '+T500)),
('델타 base 2초',(F,'baseMs: 3000','baseMs: 2000')),('델타 base 3.002초',(F,'baseMs: 3000','baseMs: 3002')),('델타 cap',(F,'capMs: 30_000','capMs: 60_000')),
('SSE base 20초',(E,'baseMs: 30_000','baseMs: 20_000')),('SSE base 30.002초',(E,'baseMs: 30_000','baseMs: 30_002')),('SSE cap',(E,'capMs: 60_000','capMs: 600_000')),
('SSE 끝낼 때 타이머 안 지움',(E,'    clearTimeout(reconnectTimer);\n','')),
('멱등 횟수 둘',(I,'attempts = 3','attempts = 2')),('멱등 횟수 넷',(I,'attempts = 3','attempts = 4')),('멱등 간격 열 배',(I,'baseDelayMs = 300','baseDelayMs = 3_000')),('멱등 간격 301',(I,'baseDelayMs = 300','baseDelayMs = 301')),
('멱등 늘리지 않음',(I,'baseDelayMs * 2 ** (attempt - 1)','baseDelayMs')),('멱등 두 배부터',(I,'2 ** (attempt - 1)','2 ** attempt')),
('흩지 않음',(K,'Math.random() * ','')),('늘리지 않음',(K,'baseMs * 2 ** failures','baseMs')),('반만 흩음',(K,'Math.random() * ','(0.5 + Math.random() / 2) * ')),
('집계 간격 고정',(A,'fullJitterDelayMs(failures, RETRY_BACKOFF)','fullJitterDelayMs(0, RETRY_BACKOFF)')),
('설정 줄을 뺌',(CONF,"    test: { setupFiles: ['./vitest.setup.ts'] },\n",'')),
('설정 값 0',(SETUP,'0.5','0')),('설정 값 0.0003',(SETUP,'0.5','0.0003')),('설정 값 0.9999',(SETUP,'0.5','0.9999')),('설정 값 0.501',(SETUP,'0.5','0.501')),
('설정을 되돌려지는 spy로',(SETUP,'Math.random = () => 0.5;',"import { vi } from 'vitest';\nvi.spyOn(Math, 'random').mockReturnValue(0.5);")),
('설정을 beforeAll의 spy로',(SETUP,'Math.random = () => 0.5;',"import { beforeAll, vi } from 'vitest';\nbeforeAll(() => {\n  vi.spyOn(Math, 'random').mockReturnValue(0.5);\n});")),
]
which,part=sys.argv[1],sys.argv[2];k,n=map(int,part.split('/'))
if which=='old':
    subprocess.run('git fetch -q --depth=1 origin c75855db7a92316d2edcbb32cbc803d132b2cc34 && rm apps/web/vitest.setup.ts && git checkout -q c75855db7a92316d2edcbb32cbc803d132b2cc34 -- apps/web',shell=True,check=True)
    M=[m for m in M if all(e[0] not in (SETUP,CONF) for e in m[1:])]
for i,(name,*edits) in enumerate(M):
    if i%n!=k: continue
    keep={e[0]:open(e[0]).read() for e in edits}
    now=dict(keep)
    for f,old,new in edits:
        assert now[f].count(old)==1,(name,old,now[f].count(old)); now[f]=now[f].replace(old,new)
    for f,s in now.items(): open(f,'w').write(s)
    r=subprocess.run('cd apps/web && NO_COLOR=1 timeout -k 5 150 bunx --no-install vitest run',shell=True,capture_output=True,text=True)
    for f,s in keep.items(): open(f,'w').write(s)
    out=r.stdout+r.stderr
    bad=sorted({re.sub(r'^ *FAIL +','',l)[:170] for l in out.splitlines() if ' FAIL ' in l})
    print(f"## [{which}] {'끊김' if r.returncode in (124,137) else '잡음' if r.returncode else '살아남음'}: {name} | {len(bad)} | {' // '.join(bad[:3])}",flush=True)
print('## done',which,part)
