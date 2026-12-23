import subprocess
B='apps/bff/src/';W='apps/web/src/';L=B+'modules/auth/session-liveness.ts'
bff='cd apps/bff && bun test src/session-store-outage.test.ts src/modules/auth/session-liveness.test.ts src/app.test.ts src/platform/fatal-errors.test.ts 2>&1'
web='cd apps/web && NO_COLOR=1 bunx vitest run src/app src/router.test.ts src/entities/auth 2>&1'
M=[
('확인 못 한 503을 웹이 로그인 안 됨으로 읽음',[(W+'router.tsx',"if (hasTrpcErrorCode(error, TRPC_ERROR_CODES.unauthorized)) return { user: null };","if (hasTrpcErrorCode(error, TRPC_ERROR_CODES.unauthorized) || hasTrpcErrorCode(error, TRPC_ERROR_CODES.serviceUnavailable)) return { user: null };")],web),
('폐기됨과 실패가 겹치면 401(폐기를 먼저 봄)',[(L,"const [live, cutoff] = await Promise.all([\n      refreshTokens.isSessionLive(claims.sessionId),\n      users.getSessionCutoff(claims.userId),\n    ]);","const [a, b] = await Promise.allSettled([refreshTokens.isSessionLive(claims.sessionId), users.getSessionCutoff(claims.userId)]);\n    if (a.status === 'fulfilled' && !a.value) return { status: 'rejected' };\n    if (a.status === 'rejected') throw a.reason;\n    if (b.status === 'rejected') throw b.reason;\n    const live = a.value; const cutoff = b.value;")],bff),
('갱신 뒤 취소를 보지 않음',[(W+'app/trpc.ts',"  if (init?.signal?.aborted) throw new DOMException('요청이 취소되었습니다.', 'AbortError');\n  if (!refreshed)","  if (!refreshed)")],web),
('SSE 503의 문구가 인증 문구',[(B+'modules/auth/middleware.ts',"message: domainErrorMessage(code)","message: domainErrorMessage(DOMAIN_ERROR_CODES.UNAUTHENTICATED)")],bff),
('userId를 로그에 더함',[(L,"stack: errorStack(error) }","stack: errorStack(error), userId: claims.userId }")],bff),
('갱신 실패는 다시 보내지 않음',[(W+'app/idempotent-retry.ts',"return typeof status !== 'number' || status >= 500;","return typeof status === 'number' && status >= 500;")],web),
('갱신 5xx면 세션 상실도 알림',[(W+'app/trpc.ts',"const refreshed = await refreshSession();","const refreshed = await refreshSession().catch((e) => { onSessionLost(); throw e; });")],web),
('errorStack이 언제나 비어 있음',[(B+'platform/logging.ts',"return error instanceof Error ? error.stack : undefined;","return undefined;")],bff),
('SSE 입장만 사용자마다 따로 세는 막이',[(B+'modules/auth/middleware.ts',"await checkSession({ token, accessTokens, ...liveness })","await checkSession({ token, accessTokens, ...liveness, warnThrottled: () => {} })")],bff),
]
for name,cmd in (('BFF',bff),('웹',web)):
    r=subprocess.run(cmd,shell=True,capture_output=True,text=True); print('바꾸기 전',name,'통과' if r.returncode==0 else '실패'+r.stdout[-2500:],flush=True)
for name,edits,cmd in M:
    olds={p:open(p).read() for p,_,_ in edits}
    for p,a,b in edits:
        s=open(p).read(); assert a in s,(name,a); open(p,'w').write(s.replace(a,b,1))
    r=subprocess.run(cmd,shell=True,capture_output=True,text=True)
    for p,s in olds.items(): open(p,'w').write(s)
    f=[l.strip()[:140] for l in r.stdout.splitlines() if l.startswith('(fail)') or l.strip().startswith('FAIL')]
    print('CAUGHT' if r.returncode else 'SURVIVED',name,'|',len(f),'|',' ## '.join(f[:3]),flush=True)
