import subprocess
W='apps/bff/src/modules/auth/middleware.ts'; S='apps/bff/src/sync-events.ts'; L='apps/bff/src/modules/auth/session-liveness.ts'; A='apps/bff/src/app.ts'
T='cd apps/bff && NO_COLOR=1 bun test src/session-store-outage.test.ts src/account-mismatch.test.ts src/app.test.ts src/auth-abuse.test.ts'
RA="return reconnectAfter(c, SSE_UNVERIFIED_RETRY_MIN_MS + Math.floor(Math.random() * SSE_UNVERIFIED_RETRY_SPREAD_MS));"
WR="    await stream.write(`retry: ${waitMs}\\n\\n`);\n"
U="    if (session.status === 'unverifiable') return whenUnverifiable(c);\n"
M=[
('SSE stream이지만 상태는 503',S,RA,"c.status(503);\n  "+RA),
('SSE 형식이 아닌 200',S,RA,"return c.text(`retry: ${SSE_UNVERIFIED_RETRY_MIN_MS + Math.floor(Math.random() * SSE_UNVERIFIED_RETRY_SPREAD_MS)}\\n\\n`);"),
('무작위를 프로세스마다 한 번만',S,"function reconnectAfter(","const once = SSE_UNVERIFIED_RETRY_MIN_MS + Math.floor(Math.random() * SSE_UNVERIFIED_RETRY_SPREAD_MS);\nfunction reconnectAfter(",(RA,"return reconnectAfter(c, once);")),
('빈 줄 없이 retry만',S,"retry: ${waitMs}\\n\\n","retry: ${waitMs}\\n"),
('폭을 5초 늘림',S,"SPREAD_MS = 20_000","SPREAD_MS = 25_000"),
('ping도 보냄',S,WR,WR+"    await stream.writeSSE({ event: 'ping', data: '' });\n"),
('토큰이 있으면 거절도 다시 붙으라고',W,U,"    if (session.status === 'unverifiable' || (session.status === 'rejected' && token)) return whenUnverifiable(c);\n"),
('핑에서 확인 못 하면 살려 둠',W,"(await checkClaims({ claims, ...liveness })).status === 'live'","(await checkClaims({ claims, ...liveness })).status !== 'rejected'"),
('거절된 세션을 확인 못 함으로',L,"{ status: 'live', claims } : { status: 'rejected' }","{ status: 'live', claims } : { status: 'unverifiable' }"),
('무효화 시각을 못 읽으면 세션만으로 들여보냄',L,"retryIdempotent(() => users.getSessionCutoff(claims.userId), retryWindow)","retryIdempotent(() => users.getSessionCutoff(claims.userId), retryWindow).catch(() => ({ exists: true, validAfterSeconds: null }))"),
('무효화 시각을 못 읽으면 거절',L,"retryIdempotent(() => users.getSessionCutoff(claims.userId), retryWindow)","retryIdempotent(() => users.getSessionCutoff(claims.userId), retryWindow).catch(() => ({ exists: false, validAfterSeconds: null }))"),
('SSE의 401 본문을 SERVER_BUSY로',W,"const code = DOMAIN_ERROR_CODES.UNAUTHENTICATED;","const code = DOMAIN_ERROR_CODES.SERVER_BUSY;"),
]
r=subprocess.run(['bash','-c',T],capture_output=True,text=True); print('## [변이 없음]','통과' if r.returncode==0 else '실패',flush=True)
for name,f,a,b,*more in M:
    src=open(f).read(); out=src
    for x,y in [(a,b),*more]:
        if out.count(x)!=1: print('## 못 찾음',name,out.count(x)); break
        out=out.replace(x,y)
    else:
        open(f,'w').write(out)
        try: r=subprocess.run(['timeout','-k','5','170','bash','-c',T],capture_output=True,text=True)
        finally: open(f,'w').write(src)
        bad=sorted({l.strip()[:150] for l in (r.stdout+r.stderr).splitlines() if '(fail)' in l})
        print(f"## [변이] {'시간 초과' if r.returncode in (124,137) else '잡음' if r.returncode else '살아남음'}: {name} | {len(bad)} | {' // '.join(bad[:3])}",flush=True)
