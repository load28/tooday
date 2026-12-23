import subprocess
B='apps/bff/src/';W='apps/web/src/'
L=B+'modules/auth/session-liveness.ts'
bff='cd apps/bff && bun test src/session-store-outage.test.ts src/modules/auth/session-liveness.test.ts src/modules/auth/session-cutoff-cache.test.ts src/app.test.ts src/platform/fatal-errors.test.ts 2>&1'
web='cd apps/web && bunx vitest run src/app/trpc.test.ts src/router.test.ts src/app/session-lost.test.ts 2>&1'
M=[
('확인 못 하면 들여보냄',[(L,"return { status: 'unverifiable' };","return { status: 'live', claims };")],bff),
('확인 못 하면 옛 401',[(L,"return { status: 'unverifiable' };","return { status: 'rejected' };")],bff),
('폐기된 세션도 503',[(L,"claims } : { status: 'rejected' };\n  } catch","claims } : { status: 'unverifiable' };\n  } catch")],bff),
('토큰이 틀려도 503',[(L,"{ claims, ...deps }) : { status: 'rejected' }","{ claims, ...deps }) : { status: 'unverifiable' }")],bff),
('조회·쓰기만 고침',[(B+'trpc/init.ts',"ctx.hasCredential) throw notSignedIn(ctx)","ctx.hasCredential) throw new DomainError(DOMAIN_ERROR_CODES.UNAUTHENTICATED)")],bff),
('사용자 확인만 고침',[(B+'trpc/init.ts',"if (!userId) throw notSignedIn(ctx)","if (!userId) throw new DomainError(DOMAIN_ERROR_CODES.UNAUTHENTICATED)")],bff),
('SSE는 옛 401',[(B+'modules/auth/middleware.ts',"session.status === 'unverifiable'","false")],bff),
('SSE 핑이 확인 못 해도 이어 감',[(B+'modules/auth/middleware.ts',".status === 'live',",".status !== 'rejected',")],bff),
('컨텍스트에서 던짐(공개 조회·로그인까지 막힘)',[(B+'trpc/context.ts',"    const userId = session.status","    if (session.status === 'unverifiable') throw new Error('x');\n    const userId = session.status")],bff),
('쿠키를 지움',[(B+'trpc/init.ts',"  if (!ctx.userId && ctx.hasCredential) throw","  if (!ctx.userId && ctx.hasCredential) ctx.clearAuthCookies();\n  if (!ctx.userId && ctx.hasCredential) throw")],bff),
('웹은 옛 401을 돌려줌',[(W+'app/trpc.ts',"const refreshed = await refreshSession();","let refreshed: boolean; try { refreshed = await refreshSession(); } catch { return unauthorized; }")],web),
('웹은 한도(429)만 옛대로',[(W+'app/trpc.ts',"const refreshed = await refreshSession();","let refreshed: boolean; try { refreshed = await refreshSession(); } catch (e) { if (e instanceof RefreshThrottledError) return unauthorized; throw e; }")],web),
('웹은 알 수 없으면 세션 상실',[(W+'app/trpc.ts',"await refreshSession();\n  if (init","await refreshSession().catch(() => false);\n  if (init")],web),
('cutoff 조회 실패만 옛 401',[(L,"users.getSessionCutoff(claims.userId),","users.getSessionCutoff(claims.userId).catch(() => ({ exists: false, validAfterSeconds: null })),")],bff),
('라이브니스 조회 실패만 옛 401',[(L,"refreshTokens.isSessionLive(claims.sessionId),","refreshTokens.isSessionLive(claims.sessionId).catch(() => false),")],bff),
('SSE의 상태만 401',[(B+'modules/auth/middleware.ts',"([503, ","([401, ")],bff),
('SSE의 코드만 UNAUTHENTICATED',[(B+'modules/auth/middleware.ts',"[503, DOMAIN_ERROR_CODES.SERVER_BUSY]","[503, DOMAIN_ERROR_CODES.UNAUTHENTICATED]")],bff),
('까닭을 남기지 않음',[(L,"    warnThrottled('session_check_failed'","    if (false) warnThrottled('session_check_failed'")],bff),
('tRPC와 SSE가 따로 셈',[(B+'app.ts',"      ...liveness,\n      accessTokens","      ...liveness,\n      warnThrottled: createThrottledWarn({ logger: log }),\n      accessTokens")],bff),
('핑의 까닭만 버림',[(B+'modules/auth/middleware.ts',"checkClaims({ claims, ...liveness })","checkClaims({ claims, ...liveness, warnThrottled: () => {} })")],bff),
('묶지 않음',[(B+'app.ts',"warnThrottled: createThrottledWarn({ logger: log }),","warnThrottled: (event, fields) => log.warn(event, { ...fields, suppressed: 0 }),")],bff),
('스택을 빼고 남김',[(L,", stack: errorStack(error) }"," }")],bff),
('오류를 통째로 남김',[(L,"message: errorMessage(error)","message: Bun.inspect(error)")],bff),
('원인의 문구를 함께 남김',[(L,"message: errorMessage(error)","message: errorMessage(error) + errorMessage((error as Error).cause)")],bff),
('폐기된 세션도 남김',[(L,"return valid ? { status: 'live', claims } : { status: 'rejected' };","if (!valid) warnThrottled('session_check_failed', {});\n    return valid ? { status: 'live', claims } : { status: 'rejected' };")],bff),
('웹은 5xx와 연결 실패만 옛대로',[(W+'app/trpc.ts',"const refreshed = await refreshSession();","let refreshed: boolean; try { refreshed = await refreshSession(); } catch (e) { if (e instanceof RefreshUnavailableError) return unauthorized; throw e; }")],web),
('수정도 다시 보냄',[(W+'router.tsx',"update: (input, signal) => rpc.task.update.mutate(input, { signal })","update: (input, signal) => retryIdempotent(() => rpc.task.update.mutate(input, { signal }), { signal })")],web),
('삭제도 다시 보냄',[(W+'router.tsx',"remove: (id, signal) => rpc.task.delete.mutate({ id }, { signal })","remove: (id, signal) => retryIdempotent(() => rpc.task.delete.mutate({ id }, { signal }), { signal })")],web),
('프로젝트 생성은 다시 보내지 않음',[(W+'router.tsx',"createProject: (input, signal) => retryIdempotent(() => rpc.task.createProject.mutate(input, { signal }), { signal })","createProject: (input, signal) => rpc.task.createProject.mutate(input, { signal })")],web),
]
for name,cmd in (('BFF',bff),('웹',web)):
    r=subprocess.run(cmd,shell=True,capture_output=True,text=True); print('바꾸기 전',name,'통과' if r.returncode==0 else '실패'+r.stdout[-3000:],flush=True)
for name,edits,cmd in M:
    olds={p:open(p).read() for p,_,_ in edits}
    for p,a,b in edits:
        s=open(p).read(); assert a in s,(name,a); open(p,'w').write(s.replace(a,b,1))
    r=subprocess.run(cmd,shell=True,capture_output=True,text=True)
    for p,s in olds.items(): open(p,'w').write(s)
    f=[l.strip()[:120] for l in r.stdout.splitlines() if l.startswith('(fail)') or l.strip().startswith('FAIL')]
    print('CAUGHT' if r.returncode else 'SURVIVED',name,'|',len(f),'|',' ## '.join(f[:3]),flush=True)
