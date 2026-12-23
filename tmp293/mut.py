import subprocess
B='apps/bff/src/';W='apps/web/src/'
L=B+'modules/auth/session-liveness.ts'
bff='cd apps/bff && timeout 90 bun test src/platform/retry-read.test.ts src/platform/config.test.ts src/session-store-outage.test.ts src/modules/auth/session-liveness.test.ts src/modules/auth/session-cutoff-cache.test.ts src/app.test.ts src/platform/fatal-errors.test.ts 2>&1'
web='cd apps/web && bunx vitest run src/app/trpc.test.ts src/router.test.ts src/app/session-lost.test.ts 2>&1'
M=[
('확인 못 하면 들여보냄',[(L,"return { status: 'unverifiable' };","return { status: 'live', claims };")],bff),
('확인 못 하면 옛 401',[(L,"return { status: 'unverifiable' };","return { status: 'rejected' };")],bff),
('폐기된 세션도 503',[(L,"claims } : { status: 'rejected' };\n  } catch","claims } : { status: 'unverifiable' };\n  } catch")],bff),
('토큰이 틀려도 503',[(L,"{ claims, ...deps }) : { status: 'rejected' }","{ claims, ...deps }) : { status: 'unverifiable' }")],bff),
('조회·쓰기만 고침',[(B+'trpc/init.ts',"ctx.hasCredential) throw noLiveSessionError(ctx)","ctx.hasCredential) throw new DomainError(DOMAIN_ERROR_CODES.UNAUTHENTICATED)")],bff),
('사용자 확인만 고침',[(B+'trpc/init.ts',"if (!userId) throw noLiveSessionError(ctx)","if (!userId) throw new DomainError(DOMAIN_ERROR_CODES.UNAUTHENTICATED)")],bff),
('SSE는 옛 401',[(B+'modules/auth/middleware.ts',"session.status === 'unverifiable'","false")],bff),
('SSE 핑이 확인 못 해도 이어 감',[(B+'modules/auth/middleware.ts',".status === 'live',",".status !== 'rejected',")],bff),
('컨텍스트에서 던짐(공개 조회·로그인까지 막힘)',[(B+'trpc/context.ts',"    const userId = session.status","    if (session.status === 'unverifiable') throw new Error('x');\n    const userId = session.status")],bff),
('쿠키를 지움',[(B+'trpc/init.ts',"  if (!ctx.userId && ctx.hasCredential) throw","  if (!ctx.userId && ctx.hasCredential) ctx.clearAuthCookies();\n  if (!ctx.userId && ctx.hasCredential) throw")],bff),
('웹은 옛 401을 돌려줌',[(W+'app/trpc.ts',"const refreshed = await refreshSession();","let refreshed: boolean; try { refreshed = await refreshSession(); } catch { return unauthorized; }")],web),
('웹은 한도(429)만 옛대로',[(W+'app/trpc.ts',"const refreshed = await refreshSession();","let refreshed: boolean; try { refreshed = await refreshSession(); } catch (e) { if (e instanceof RefreshThrottledError) return unauthorized; throw e; }")],web),
('웹은 알 수 없으면 세션 상실',[(W+'app/trpc.ts',"await refreshSession();\n  if (init","await refreshSession().catch(() => false);\n  if (init")],web),
('cutoff 조회 실패만 옛 401',[(L,"users.getSessionCutoff(claims.userId), retryWindow)","users.getSessionCutoff(claims.userId), retryWindow).catch(() => ({ exists: false, validAfterSeconds: null }))")],bff),
('라이브니스 조회 실패만 옛 401',[(L,"refreshTokens.isSessionLive(claims.sessionId), retryWindow)","refreshTokens.isSessionLive(claims.sessionId), retryWindow).catch(() => false)")],bff),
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

R=B+'platform/retry-read.ts';S=B+'platform/config/session.ts';W2=B+'modules/auth/middleware.ts'
M+=[
('리뷰 R2: 웹이 503을 로그인 안 됨으로 읽음',[(W+'router.tsx',"if (hasTrpcErrorCode(error, TRPC_ERROR_CODES.unauthorized)) return { user: null };","if (hasTrpcErrorCode(error, TRPC_ERROR_CODES.unauthorized) || (error as { data?: { httpStatus?: number } }).data?.httpStatus === 503) return { user: null };")],web),
('리뷰 S2: SSE 입장이 까닭을 버림',[(W2,"checkSession({ token, accessTokens, ...liveness })","checkSession({ token, accessTokens, ...liveness, warnThrottled: () => {} })")],bff),
('리뷰 S3: 한쪽이 폐기면 다른 쪽 실패도 401',[(L,"  } catch (error) {\n","  } catch (error) {\n    if ((await refreshTokens.isSessionLive(claims.sessionId).catch(() => null)) === false) return { status: 'rejected' };\n    if ((await users.getSessionCutoff(claims.userId).catch(() => null))?.exists === false) return { status: 'rejected' };\n")],bff),
('리뷰: SSE 503의 문구가 인증 문구',[(W2,"domainErrorMessage(code)","domainErrorMessage(DOMAIN_ERROR_CODES.UNAUTHENTICATED)")],bff),
('간격을 지키지 않음',[(R,"asked * everyMs, elapsedMs","elapsedMs, 0")],bff),
('다시 묻지 않음',[(R,"nextMs >= withinMs","true")],bff),
('기간 대신 네 번',[(R,"nextMs >= withinMs","asked >= 4")],bff),
('기다리지 않음',[(R,"await Bun.sleep(nextMs - elapsedMs);","")],bff),
('첫 간격을 뺌',[(R,"asked * everyMs","(asked - 1) * everyMs")],bff),
('기간의 끝에서 한 번 더',[(R,"nextMs >= withinMs","nextMs > withinMs")],bff),
('늦게 실패해도 간격만큼 더 기다림',[(R,"Math.max(asked * everyMs, elapsedMs)","elapsedMs + everyMs")],bff),
('라이브니스는 한 번만',[(L,"retryRead(() => refreshTokens.isSessionLive(claims.sessionId), retryWindow)","refreshTokens.isSessionLive(claims.sessionId)")],bff),
('cutoff는 한 번만',[(L,"retryRead(() => users.getSessionCutoff(claims.userId), retryWindow)","users.getSessionCutoff(claims.userId)")],bff),
('앱이 설정을 쓰지 않음',[(B+'app.ts',"deps.config.sessionCheckRetry","{ everyMs: 0, withinMs: 0 }")],bff),
('기간을 3초로',[(S,"withinMs: 4 * SECOND_MS","withinMs: 3 * SECOND_MS")],bff),
('간격을 0.1초로',[(S,"everyMs: SECOND_MS","everyMs: 100")],bff),
('tRPC는 다시 묻지 않음',[(B+'trpc/context.ts',"warnThrottled, retryWindow });","warnThrottled, retryWindow: { everyMs: 0, withinMs: 0 } });")],bff),
('SSE 입장은 다시 묻지 않음',[(W2,"checkSession({ token, accessTokens, ...liveness })","checkSession({ token, accessTokens, ...liveness, retryWindow: { everyMs: 0, withinMs: 0 } })")],bff),
('SSE 핑은 다시 묻지 않음',[(W2,"checkClaims({ claims, ...liveness })","checkClaims({ claims, ...liveness, retryWindow: { everyMs: 0, withinMs: 0 } })")],bff),
('물을 때마다 로그를 남김',[(L,"retryRead(() => refreshTokens.isSessionLive(claims.sessionId), retryWindow)","retryRead(() => refreshTokens.isSessionLive(claims.sessionId).catch((error) => { warnThrottled('session_check_failed', { message: errorMessage(error) }); throw error; }), retryWindow)")],bff),
('두 조회를 묶어 다시 물음',[(L,"""await Promise.all([
      retryRead(() => refreshTokens.isSessionLive(claims.sessionId), retryWindow),
      retryRead(() => users.getSessionCutoff(claims.userId), retryWindow),
    ])""","""await retryRead(() => Promise.all([refreshTokens.isSessionLive(claims.sessionId), users.getSessionCutoff(claims.userId)]), retryWindow)""")],bff),
]
import sys
M=[m for m in M if any(p==R for p,_,_ in m[1])]
assert len(M)==7,len(M)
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
