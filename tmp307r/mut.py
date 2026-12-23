import subprocess,re,sys,glob,os
R='apps/bff/src/'
C='trpc/context.ts'; I='trpc/init.ts'; A='modules/auth/router.ts'; T='modules/task/router.ts'
RET="retryIdempotent(() => refreshTokens.revoke(presented), retryWindow)"
IMP="import { protectedProcedure, router } from '#bff/trpc/init';"
def extra(kind,body): return [(T,IMP,f"import {{ protectedProcedure, router, {kind} }} from '#bff/trpc/init';"),(T,"  return router({\n    snapshot:",f"  return router({{\n    extra: {kind}.{body},\n    snapshot:")]
L=[
('업무 라우터에 publicProcedure 추가',extra('publicProcedure',"query(() => 1)")),
('업무 라우터에 authEntryProcedure 추가',extra('authEntryProcedure',"mutation(() => 1)")),
('업무 라우터에 sessionProcedure 추가',extra('sessionProcedure',"query(() => 1)")),
('세션을 물어만 보고 거절하지 않음',extra('publicProcedure',"query(async ({ ctx }) => { await ctx.session(); return 1; })")),
('서명만 본 id로 업무를 읽음',extra('publicProcedure',"query(async ({ ctx }) => { const id = await ctx.signedUserId(); return id ? projects.listByUser(id) : []; })")),
('확인 못 하면 서명만 본 id로 들임',[(I,"return next({ ctx: session });","return next({ ctx: session.unverifiable ? { ...session, userId: await ctx.signedUserId() } : session });")]),
('폐기됐으면 서명만 본 id로 들임',[(I,"return next({ ctx: session });","return next({ ctx: { ...session, userId: session.userId ?? (session.unverifiable ? null : await ctx.signedUserId()) } });")]),
('다른 계정은 쓰기만 거절',[(I,"if (accountChanged)","if (accountChanged && type === 'mutation')")]),
('다른 계정은 읽기만 거절',[(I,"if (accountChanged)","if (accountChanged && type === 'query')")]),
('확인 못 한 쓰기를 401로',[(I,"if (!userId) throw noLiveSessionError(ctx);","if (!userId) throw noLiveSessionError(type === 'mutation' ? { ...ctx, unverifiable: false } : ctx);")]),
('확인한 약속을 요청끼리 나눠 씀',[(C,"    let checked: Promise<RequestSession> | undefined;\n",""),(C,"  return (opts: FetchCreateContextFnOptions, c: HonoContext): TrpcContext => {","  let checked: Promise<RequestSession> | undefined;\n  return (opts: FetchCreateContextFnOptions, c: HonoContext): TrpcContext => {")]),
('쿠키로 온 로그아웃은 다시 안 함',[(A,"await "+RET,"await (ctx.refreshToken ? refreshTokens.revoke(presented) : "+RET+")")]),
('본문으로 온 로그아웃은 다시 안 함',[(A,"await "+RET,"await (ctx.refreshToken ? "+RET+" : refreshTokens.revoke(presented))")]),
('다시 하는 시간을 라우터에 안 넘김',[('app.ts',"hashEmail, retryWindow: deps.config.sessionStoreRetry }","hashEmail, retryWindow: { everyMs: 0, withinMs: 0 } }")]),
('로그아웃 한도를 IP와 사용자 둘 다',[(I,"    await ctx.rateLimit('trpcAnon', userId ??","    if (userId) await ctx.rateLimit('trpcAnon', rateLimitIpSubject(ctx.clientIp), path, userId);\n    await ctx.rateLimit('trpcAnon', userId ??")]),
('쿠키 토큰은 IP로 셈',[(C,"const claims = accessToken ? await accessTokens.verify(accessToken) : null;","const claims = accessToken && c.req.header('Authorization') ? await accessTokens.verify(accessToken) : null;")]),
('확인된 사용자를 면제 경로에서 안 셈',[(I,"  if (session.userId) {","  if (session.userId && !isExemptFromAnonymousLimit(path)) {")]),
('폐기 실패 때 성공으로(토큰 없을 때만)',[(A,"await "+RET,"await "+RET+".catch(async (error) => { if (await ctx.signedUserId()) throw error; })")]),
]
TT='src/session-store-outage.test.ts src/auth-abuse.test.ts src/app.test.ts src/account-mismatch.test.ts src/app.security.test.ts src/trpc '+' '.join(x[len('apps/bff/'):] for x in glob.glob('apps/bff/src/modules/auth/*.test.ts'))
WIDE='src'
def run(name,tests=None):
    o=subprocess.run(f'cd apps/bff && bun test {tests or TT} 2>&1',shell=True,capture_output=True,text=True,errors='replace').stdout
    f=[l for l in o.splitlines() if l.startswith('(fail)')]
    if not f and tests is None and name!='기준': return run(name+'(BFF 전체)',WIDE)
    print(f'## {"잡음" if f else "살아남음"} {name}: {len(f)} {[x[7:110] for x in f[:3]] if f else re.findall(r"[0-9]+ (?:pass|fail|skip)",o)}',flush=True)
run('기준')
for name,edits in L[3:][int(sys.argv[1])::3]:
    saved={}
    ok=True
    for p,a,b in edits:
        s=open(R+p).read(); saved.setdefault(p,s)
        if s.count(a)!=1: print('## 적용 못 함',name,p,s.count(a),flush=True); ok=False; break
        open(R+p,'w').write(s.replace(a,b))
    if ok: run(name)
    for p,s in saved.items(): open(R+p,'w').write(s)
