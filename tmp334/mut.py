import subprocess,sys
W='apps/bff/src/modules/auth/middleware.ts'; S='apps/bff/src/sync-events.ts'; A='apps/bff/src/app.ts'; I='apps/bff/src/trpc/init.ts'; L='apps/bff/src/modules/auth/session-liveness.ts'; E='apps/web/src/app/task-events.ts'
U="    if (session.status === 'unverifiable') return whenUnverifiable(c);\n"
RA="return reconnectAfter(c, SSE_UNVERIFIED_RETRY_MIN_MS + Math.floor(Math.random() * SSE_UNVERIFIED_RETRY_SPREAD_MS));"
WR="    await stream.write(`retry: ${waitMs}\\n\\n`);\n"
B='cd apps/bff && NO_COLOR=1 bun test src/session-store-outage.test.ts src/account-mismatch.test.ts src/app.test.ts src/auth-abuse.test.ts'
V='cd apps/web && NO_COLOR=1 bunx --no-install vitest run src/app/task-events.test.ts'
M=[
('확인 못 함을 401로',W,U,"",B,[("if (session.status === 'rejected')","if (session.status !== 'live')")]),
('거절도 다시 붙으라고',W,"if (session.status === 'unverifiable') return","if (session.status !== 'live') return",B,[]),
('거절만 다시 붙으라고',W,U,"    if (session.status === 'rejected') return whenUnverifiable(c);\n",B,[("if (session.status === 'rejected') {","if (session.status !== 'live') {")]),
('SSE도 전처럼 503',A,"whenUnverifiable: reconnectLater,","whenUnverifiable: () => new Response('{}', { status: 503 }),",B,[]),
('204로 답함',S,RA,"return new Response(null, { status: 204 });",B,[]),
('흩지 않고 최소만',S,RA,"return reconnectAfter(c, SSE_UNVERIFIED_RETRY_MIN_MS);",B,[]),
('흩지 않고 가운데만',S,RA,"return reconnectAfter(c, 15_000);",B,[]),
('최소를 빼먹음',S,"SSE_UNVERIFIED_RETRY_MIN_MS + Math","Math",B,[]),
('폭이 절반',S,"SPREAD_MS = 20_000","SPREAD_MS = 10_000",B,[]),
('상한의 30초를 씀',S,RA,"return reconnectAfter(c, SSE_LIMIT_RETRY_MS);",B,[]),
('상한도 흩음',S,"return reconnectAfter(c, SSE_LIMIT_RETRY_MS);","return reconnectLater(c);",B,[]),
('변경 신호도 보냄',S,WR,WR+"    await stream.writeSSE({ event: SYNC_CHANGE_EVENT, data: '' });\n",B,[]),
('계정 바뀜 신호도 보냄',S,WR,WR+"    await stream.writeSSE({ event: SYNC_ACCOUNT_CHANGED_EVENT, data: '' });\n",B,[]),
('닫지 않음',S,WR,WR+"    await stream.sleep(600_000);\n",B,[]),
('기다림을 싣지 않음',S,WR,"",B,[]),
('자리를 먼저 잡고 놓지 않음',A,"      whenUnverifiable: reconnectLater,","      whenUnverifiable: (c) => { sseConnections.tryAcquire(c.get('auth')?.userId ?? [...((sseConnections as unknown as { users?: Set<string> }).users ?? [])][0] ?? 'x'); return reconnectLater(c); },",B,[]),
('까닭을 남기지 않음',L,"    warnThrottled('session_check_failed', { message: errorMessage(error), stack: errorStack(error) });\n","    void error;\n",B,[]),
('tRPC의 확인 못 함을 401로',I,"unverifiable ? DOMAIN_ERROR_CODES.SERVER_BUSY : DOMAIN_ERROR_CODES.UNAUTHENTICATED","DOMAIN_ERROR_CODES.UNAUTHENTICATED",B,[]),
('tRPC의 거절을 503으로',I,"unverifiable ? DOMAIN_ERROR_CODES.SERVER_BUSY : DOMAIN_ERROR_CODES.UNAUTHENTICATED","DOMAIN_ERROR_CODES.SERVER_BUSY",B,[]),
('상한의 30초를 줄임',S,"SSE_LIMIT_RETRY_MS = 30_000","SSE_LIMIT_RETRY_MS = 5_000",B,[]),
('웹: 브라우저가 다시 붙는 중에도 갱신',E,"if (closed || source.readyState !== EventSource.CLOSED) return;","if (closed) return;",V,[]),
('웹: 열리면 변경으로 봄',E,"    source.addEventListener('error'","    source.addEventListener('open', onChange);\n    source.addEventListener('error'",V,[]),
('웹: 열리면 실패 수를 지움',E,"    source.addEventListener('error'","    source.addEventListener('open', () => {\n      failures = 0;\n    });\n    source.addEventListener('error'",V,[]),
]
# 자리 변이는 처리기 앞에서 토큰의 사용자를 알 수 없어 미들웨어에서 만든다
M=[m for m in M if m[0]!='자리를 먼저 잡고 놓지 않음']+[
('확인 못 해도 들여보냄',W,U+"    if (session.status === 'rejected') {","    if (session.status === 'unverifiable' && token) {\n      const claims = await accessTokens.verify(token);\n      if (claims) {\n        c.set('auth', { userId: claims.userId, isSessionStillLive: async () => true });\n        return void (await next());\n      }\n    }\n    if (session.status !== 'live') {",B,[]),
('확인 못 하면 들여보내되 핑에서 닫음',W,U+"    if (session.status === 'rejected') {","    if (session.status === 'unverifiable' && token) {\n      const claims = await accessTokens.verify(token);\n      if (claims) {\n        c.set('auth', { userId: claims.userId, isSessionStillLive: async () => false });\n        return void (await next());\n      }\n    }\n    if (session.status !== 'live') {",B,[]),
('자리를 잡은 채 다시 붙으라고 함',A,"      whenUnverifiable: reconnectLater,","      whenUnverifiable: (c) => {\n        const payload = JSON.parse(atob((c.req.header('Authorization') ?? '').split('.')[1] ?? 'e30='));\n        sseConnections.tryAcquire(payload.sub);\n        return reconnectLater(c);\n      },",B,[]),
]
k,n=map(int,sys.argv[1].split('/'))
if k==0:
    for t in (B,V):
        r=subprocess.run(['bash','-c',t],capture_output=True,text=True); print('## [변이 없음]','통과' if r.returncode==0 else '실패',flush=True)
for i,(name,f,a,b,t,more) in enumerate(M):
    if i%n!=k: continue
    src=open(f).read(); out=src
    for x,y in [(a,b),*more]:
        if out.count(x)!=1: print('## 못 찾음',name,x[:60],out.count(x)); break
        out=out.replace(x,y)
    else:
        open(f,'w').write(out)
        try: r=subprocess.run(['timeout','-k','5','170','bash','-c',t],capture_output=True,text=True)
        finally: open(f,'w').write(src)
        bad=sorted({l.strip()[:130] for l in (r.stdout+r.stderr).splitlines() if ' FAIL ' in l or '(fail)' in l})
        print(f"## [변이] {'끝나지 않아 잡음' if r.returncode in (124,137) else '잡음' if r.returncode else '살아남음'}: {name} | {len(bad)} | {' // '.join(bad[:2])}",flush=True)
