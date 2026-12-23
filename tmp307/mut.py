import subprocess,re
R='apps/bff/src/'
C='trpc/context.ts'; I='trpc/init.ts'; A='modules/auth/router.ts'; M='modules/auth/adapters/'
RET="retryIdempotent(() => refreshTokens.revoke(presented), retryWindow)"
L=[
('늘 확인(옛 동작)',C,"    return {\n      session:","    checked = readSession();\n    void checked;\n    return {\n      session:"),
('매번 다시 묻기',C,"checked ??= readSession();","checked = readSession();"),
('공개도 세션 확인',I,"use(withoutSession)","use(withSession)"),
('로그인·가입·갱신도 세션 확인',I,"authEntryProcedure = t.procedure.use(domainErrorMapper)","authEntryProcedure = t.procedure.use(domainErrorMapper).use(withSession)"),
('확인하지 않는 프로시저를 더함','modules/pub/router.ts',"export const pubRouter = router({","export const pubRouter = router({\n  extra: publicProcedure.query(() => 1),"),
('사용자 확인을 공개로',A,"getCurrentUser: sessionProcedure","getCurrentUser: publicProcedure"),
('모두 로그아웃을 세션 프로브로',A,"logoutAll: protectedProcedure","logoutAll: (sessionProcedure as typeof protectedProcedure)"),
('로그아웃 한도를 IP로만',I,"userId ?? rateLimitIpSubject(ctx.clientIp)","rateLimitIpSubject(ctx.clientIp)"),
('로그아웃을 사용자 한도로',I,"await ctx.rateLimit('trpcAnon', userId ??","await ctx.rateLimit(userId ? 'trpcUser' : 'trpcAnon', userId ??"),
('로그아웃에 한도 없음',I,"    await ctx.rateLimit('trpcAnon', userId ?? rateLimitIpSubject(ctx.clientIp), path, userId);\n",""),
('서명 확인 없이 userId',C,"const claims = accessToken ? await accessTokens.verify(accessToken) : null;\n        return claims?.userId ?? null;","return accessToken ? (JSON.parse(atob(accessToken.split('.')[1] ?? 'e30')).sub ?? null) : null;"),
('공개 조회에 IP 한도',I,"  if (!isExemptFromAnonymousLimit(path)) {\n    const userId","  {\n    const userId"),
('확인한 익명에 한도 없음',I,"    await ctx.rateLimit('trpcAnon', rateLimitIpSubject(ctx.clientIp), path);\n  }\n  return next({ ctx: session })","  }\n  return next({ ctx: session })"),
('확인한 사용자에 한도 없음',I,"    await ctx.rateLimit('trpcUser', session.userId, path, session.userId);\n",""),
('로그에 사용자 없음(로그아웃)',I,"rateLimitIpSubject(ctx.clientIp), path, userId)","rateLimitIpSubject(ctx.clientIp), path)"),
('로그에 사용자 없음(전역)',I,"session.userId, path, session.userId)","session.userId, path)"),
('로그에 사용자 없음(재확인)',A,"ctx.userId, path, ctx.userId)","ctx.userId, path, '')"),
('확인 못 함을 401로',I,"unverifiable ? DOMAIN_ERROR_CODES.SERVER_BUSY : DOMAIN_ERROR_CODES.UNAUTHENTICATED","unverifiable && !unverifiable ? DOMAIN_ERROR_CODES.SERVER_BUSY : DOMAIN_ERROR_CODES.UNAUTHENTICATED"),
('다른 계정 검사 뺌',C,"accountChanged: userId !== null && isMeantForAnotherAccount({ c, userId })","accountChanged: false"),
('프로브가 폐기를 익명으로',I,"if (!ctx.userId && ctx.hasCredential)","if (!ctx.userId && ctx.hasCredential && ctx.unverifiable)"),
('로그아웃을 다시 안 함',A,"await "+RET,"await refreshTokens.revoke(presented); void retryIdempotent; void retryWindow"),
('토큰이 있을 때만 다시 함',A,"await "+RET,"await ((await ctx.signedUserId()) ? "+RET+" : refreshTokens.revoke(presented))"),
('폐기 실패를 성공으로',A,"refreshTokens.revoke(presented), retryWindow)","refreshTokens.revoke(presented), retryWindow).catch(() => {})"),
('실패해도 쿠키를 지움',A,"      const presented = ctx.refreshToken ?? input?.refreshToken;\n","      const presented = ctx.refreshToken ?? input?.refreshToken;\n      ctx.clearAuthCookies();\n"),
('메모리 폐기가 사용자 전체',M+'memory.ts',"if (current) this.revokeSession(current.sessionId);","if (current) await this.revokeAllForUser(current.userId);"),
('메모리 폐기가 없는 토큰에 던짐',M+'memory.ts',"if (current) this.revokeSession(current.sessionId);","if (!current) throw new Error('none');\n    this.revokeSession(current.sessionId);"),
('SQL 폐기가 없는 토큰에 던짐',M+'sql.ts',"if (sessionId) await this.revokeSession(sessionId);","if (!sessionId) throw new Error('none');\n    await this.revokeSession(sessionId);"),
('Redis 폐기가 없는 토큰에 던짐',M+'redis.ts',"if (stored) await this.revokeSession(stored.sessionId);","if (!stored) throw new Error('none');\n    await this.revokeSession(stored.sessionId);"),
]
APP='src/session-store-outage.test.ts src/auth-abuse.test.ts src/account-mismatch.test.ts src/app.test.ts src/trpc'
STORE='src/modules/auth/adapters'
def run(name):
    T=STORE if ' 폐기가 ' in name else APP
    o=subprocess.run(f'cd apps/bff && bun test {T} 2>&1',shell=True,capture_output=True,text=True,errors='replace').stdout
    f=[l for l in o.splitlines() if l.startswith('(fail)')]
    print(f'## {"잡음" if f else "살아남음"} {name}: {len(f)} {[x[7:90] for x in f[:3]] if f else re.findall(r"[0-9]+ (?:pass|fail|skip)",o)}',flush=True)
def types(name):
    o=subprocess.run('cd apps/bff && bunx --no-install tsc --noEmit 2>&1',shell=True,capture_output=True,text=True).stdout
    e=[l for l in o.splitlines() if 'error TS' in l]
    print(f'## 타입 {name}: 오류 {len(e)} {e[:2]}',flush=True)
def each(ms,fn):
    for n,p,a,b in ms:
        s=open(R+p).read()
        if s.count(a)!=1: print('## 적용 못 함',n,s.count(a),flush=True); continue
        open(R+p,'w').write(s.replace(a,b).replace('import { protectedProcedure, router }','import { protectedProcedure, publicProcedure, sessionProcedure, router }')); fn(n); open(R+p,'w').write(s)
import sys
k=int(sys.argv[1])
run('기준'); run('기준 폐기가 저장소')
if k==0: each([
 ('공개도 세션 확인',I,"use(withoutSession)","use(withSession)"),
 ('업무 조회를 공개로','modules/task/router.ts',"    projects: protectedProcedure","    projects: publicProcedure"),
 ('세션 프로브로 바꿈','modules/task/router.ts',"    projects: protectedProcedure","    projects: sessionProcedure"),
 ('컨텍스트에 userId',C,"export type TrpcContext = {\n","export type TrpcContext = {\n  userId: string | null;\n"),
],types)
each(L[k::2],run)
