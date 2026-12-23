import subprocess,re
R='apps/bff/src/'
M=[
('늘 확인(옛 동작)','trpc/context.ts',"    return {\n      session:","    checked = readSession();\n    await checked;\n    return {\n      session:"),
('매번 다시 묻기','trpc/context.ts',"checked ??= readSession();","checked = readSession();"),
('공개도 세션 확인','trpc/init.ts',"use(withoutSession)","use(withSession)"),
('로그아웃 한도를 IP로만','trpc/init.ts',"userId ?? rateLimitIpSubject(ctx.clientIp)","rateLimitIpSubject(ctx.clientIp)"),
('로그아웃을 사용자 한도로','trpc/init.ts',"await ctx.rateLimit('trpcAnon', userId ??","await ctx.rateLimit(userId ? 'trpcUser' : 'trpcAnon', userId ??"),
('서명 확인 없이 userId','trpc/context.ts',"(accessToken && (await accessTokens.verify(accessToken))?.userId) || null","(accessToken && JSON.parse(atob(accessToken.split('.')[1] ?? 'e30')).sub) || null"),
('공개 조회에 IP 한도','trpc/init.ts',"  if (!isExemptFromAnonymousLimit(path)) {\n    const userId","  {\n    const userId"),
('확인한 익명에 한도 없음','trpc/init.ts',"    await ctx.rateLimit('trpcAnon', rateLimitIpSubject(ctx.clientIp), path);\n  }\n  return next({ ctx: session })","  }\n  return next({ ctx: session })"),
('확인한 사용자에 한도 없음','trpc/init.ts',"    await ctx.rateLimit('trpcUser', session.userId, path, session.userId);\n",""),
('로그에 사용자 없음(로그아웃)','trpc/init.ts',"rateLimitIpSubject(ctx.clientIp), path, userId)","rateLimitIpSubject(ctx.clientIp), path)"),
('로그에 사용자 없음(전역)','trpc/init.ts',"session.userId, path, session.userId)","session.userId, path)"),
('로그에 사용자 없음(재확인)','modules/auth/router.ts',"ctx.userId, path, ctx.userId)","ctx.userId, path, '')"),
('확인 못 함을 401로','trpc/init.ts',"unverifiable ? DOMAIN_ERROR_CODES.SERVER_BUSY : DOMAIN_ERROR_CODES.UNAUTHENTICATED","unverifiable && !unverifiable ? DOMAIN_ERROR_CODES.SERVER_BUSY : DOMAIN_ERROR_CODES.UNAUTHENTICATED"),
('다른 계정 검사 뺌','trpc/context.ts',"accountChanged: userId !== null && isMeantForAnotherAccount({ c, userId })","accountChanged: false"),
('로그아웃을 다시 안 함','modules/auth/router.ts',"await retryIdempotent(() => refreshTokens.revoke(presented), retryWindow)","await refreshTokens.revoke(presented); void retryIdempotent; void retryWindow"),
('폐기 실패를 성공으로','modules/auth/router.ts',"refreshTokens.revoke(presented), retryWindow)","refreshTokens.revoke(presented), retryWindow).catch(() => {})"),
('프로브가 폐기를 익명으로','trpc/init.ts',"if (!ctx.userId && ctx.hasCredential)","if (!ctx.userId && ctx.hasCredential && ctx.unverifiable)"),
]
import sys
T='src/session-store-outage.test.ts src/auth-abuse.test.ts src/app.test.ts src/account-mismatch.test.ts src/app.security.test.ts src/trpc'
def run(name):
    o=subprocess.run(f'cd apps/bff && bun test {T} 2>&1',shell=True,capture_output=True,text=True,errors='replace').stdout
    f=[l for l in o.splitlines() if l.startswith('(fail)')]
    print(f'## {"잡음" if f else "살아남음"} {name}: {len(f)} {f[0][:140] if f else re.findall(r"[0-9]+ pass",o)}',flush=True)
run('기준')
k=int(sys.argv[1]) if len(sys.argv)>1 else 0
for n,p,a,b in M[k::(int(sys.argv[2]) if len(sys.argv)>2 else 3)]:
    s=open(R+p).read(); assert s.count(a)==1,(n,s.count(a))
    t=s.replace(a,b)
    if n.startswith('늘 확인'): t=t.replace("return (opts: FetchCreateContextFnOptions, c: HonoContext): TrpcContext =>","return async (opts: FetchCreateContextFnOptions, c: HonoContext): Promise<TrpcContext> =>")
    open(R+p,'w').write(t); run(n); open(R+p,'w').write(s)
