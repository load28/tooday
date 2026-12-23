import subprocess,sys
B='apps/bff/src/';W='apps/web/src/';L=B+'modules/auth/session-liveness.ts';M_=B+'modules/auth/middleware.ts';R=B+'platform/retry-read.ts'
bff='cd apps/bff && bun test src/session-store-outage.test.ts src/modules/auth/session-liveness.test.ts src/app.test.ts src/platform/retry-read.test.ts src/platform/config.test.ts 2>&1'
web='cd apps/web && NO_COLOR=1 bunx vitest run src/app src/router.test.ts src/entities/auth 2>&1'
SET={'bff':[
('폐기됨과 실패가 겹치면 401',[(L,"    const [live, cutoff] = await Promise.all([","    if (!(await refreshTokens.isSessionLive(claims.sessionId).catch(() => true))) return { status: 'rejected' };\n    const [live, cutoff] = await Promise.all([")]),
('SSE 503의 문구가 인증 문구',[(M_,"message: domainErrorMessage(code)","message: domainErrorMessage(DOMAIN_ERROR_CODES.UNAUTHENTICATED)")]),
('SSE 입장이 까닭을 버림',[(M_,"await checkSession({ token, accessTokens, ...liveness })","await checkSession({ token, accessTokens, ...liveness, warnThrottled: () => {} })")]),
('운영 값이 다시 묻지 않음',[(B+'platform/config/session.ts',"{ everyMs: SECOND_MS, withinMs: 4 * SECOND_MS }","{ everyMs: 0, withinMs: 0 }")]),
('앱이 설정을 쓰지 않음',[(B+'app.ts',"retryWindow: deps.config.sessionCheckRetry","retryWindow: { everyMs: 0, withinMs: 0 }")]),
('라이브니스만 다시 물음',[(L,"retryRead(() => users.getSessionCutoff(claims.userId), retryWindow)","users.getSessionCutoff(claims.userId)")]),
('cutoff만 다시 물음',[(L,"retryRead(() => refreshTokens.isSessionLive(claims.sessionId), retryWindow)","refreshTokens.isSessionLive(claims.sessionId)")]),
('핑만 다시 묻지 않음',[(M_,"checkClaims({ claims, ...liveness })","checkClaims({ claims, ...liveness, retryWindow: { everyMs: 0, withinMs: 0 } })")]),
('SSE 입장만 다시 묻지 않음',[(M_,"await checkSession({ token, accessTokens, ...liveness })","await checkSession({ token, accessTokens, ...liveness, retryWindow: { everyMs: 0, withinMs: 0 } })")]),
('tRPC만 다시 묻지 않음',[(B+'trpc/context.ts',"warnThrottled, retryWindow });","warnThrottled, retryWindow: { everyMs: 0, withinMs: 0 } });")]),
('기간을 넘겨도 다시 물음',[(R,"if (nextMs >= withinMs) throw error;","if (asked >= 4 && nextMs >= withinMs * 4) throw error;")]),
('기간이 지나도 한 번 더 물음',[(R,"nextMs >= withinMs","nextMs - everyMs >= withinMs")]),
('처음부터 간격만큼 쉼',[(R,"await Bun.sleep(nextMs - elapsedMs)","await Bun.sleep(everyMs)")]),
('첫 오류를 던짐',[(R,"  for (let asked","  let first: unknown;\n  for (let asked"),(R,"    } catch (error) {","    } catch (error) {\n      first ??= error;"),(R,"throw error;","throw first;")]),
('다시 물을 때마다 두 조회를 함께',[(L,"      retryRead(() => refreshTokens.isSessionLive(claims.sessionId), retryWindow),\n      retryRead(() => users.getSessionCutoff(claims.userId), retryWindow),\n    ]);","      refreshTokens.isSessionLive(claims.sessionId),\n      users.getSessionCutoff(claims.userId),\n    ]).catch(() => retryRead(() => Promise.all([refreshTokens.isSessionLive(claims.sessionId), users.getSessionCutoff(claims.userId)]), retryWindow));")]),
('다시 묻고도 실패하면 들여보냄',[(L,"return { status: 'unverifiable' };","return { status: 'live', claims };")]),
],'web':[
('확인 못 한 503을 웹이 로그인 안 됨으로 읽음',[(W+'router.tsx',"if (hasTrpcErrorCode(error, TRPC_ERROR_CODES.unauthorized)) return { user: null };","if (hasTrpcErrorCode(error, TRPC_ERROR_CODES.unauthorized) || hasTrpcErrorCode(error, TRPC_ERROR_CODES.serviceUnavailable)) return { user: null };")]),
('갱신 5xx를 세션 상실로도 알림',[(W+'app/trpc.ts',"const refreshed = await refreshSession();","const refreshed = await refreshSession().catch((e) => { onSessionLost({ checkingUser: false }); throw e; });")]),
('웹은 옛 401을 돌려줌',[(W+'app/trpc.ts',"const refreshed = await refreshSession();","let refreshed: boolean; try { refreshed = await refreshSession(); } catch { return unauthorized; }")]),
('T292: 사용자 확인인지 알리지 않음',[(W+'app/trpc.ts',"checkingUser: isAuthRequest(input, [USER_CHECK])","checkingUser: false")]),
('T292: 언제나 사용자 확인이라고 알림',[(W+'app/trpc.ts',"checkingUser: isAuthRequest(input, [USER_CHECK])","checkingUser: true")]),
('T292: 알던 사용자를 보지 않음',[(W+'router.tsx',"if (checkingUser && !auth.hasUser()) return;","if (checkingUser) return;")]),
('T292: 거절된 갱신을 알리지 않음',[(W+'app/trpc.ts',"    onSessionLost({ checkingUser","    void ({ checkingUser")]),
]}
SET['retry']=[x for x in SET['bff'] if x[1][0][0]==R]+[('간격을 두 배로',[(R,'asked * everyMs','2 * asked * everyMs')])]
side=sys.argv[1]; cmd={'bff':bff,'web':web,'retry':'cd apps/bff && bun test src/platform/retry-read.test.ts 2>&1'}[side]
r=subprocess.run(cmd,shell=True,capture_output=True,text=True); print('바꾸기 전',side,'통과' if r.returncode==0 else '실패'+r.stdout[-2500:],flush=True)
for name,edits in SET[side]:
    olds={p:open(p).read() for p,_,_ in edits}
    try:
        for p,a,b in edits:
            s=open(p).read(); assert a in s,(name,a); open(p,'w').write(s.replace(a,b,1))
        r=subprocess.run(cmd,shell=True,capture_output=True,text=True)
    finally:
        for p,s in olds.items(): open(p,'w').write(s)
    f=[l.strip()[:150] for l in r.stdout.splitlines() if l.startswith('(fail)') or l.strip().startswith('FAIL')]
    print('CAUGHT' if r.returncode else 'SURVIVED',name,'|',len(f),'|',' ## '.join(f[:2]),flush=True)
