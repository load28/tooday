import subprocess
B='apps/bff/src/';S='packages/shared/src/'
CMD='(cd packages/shared && bun test src/user.test.ts 2>&1) && cd apps/bff && bun test src/account-mismatch.test.ts 2>&1'
I=B+'trpc/init.ts';T=B+'modules/auth/token.ts';E=B+'sync-events.ts';A=B+'modules/auth/router.ts';K=B+'modules/task/router.ts'
THROW="  if (accountChanged) throw new DomainError(DOMAIN_ERROR_CODES.ACCOUNT_CHANGED);"
NOUSER="  if (!userId) throw noLiveSessionError(ctx);"
SSE="""    if (isMeantForAnotherAccount({ c, userId })) {
      return streamSSE(c, (stream) => stream.writeSSE({ event: SYNC_ACCOUNT_CHANGED_EVENT, data: '' }));
    }
"""
SEAT="    const taken = await takeSseSeat({ userId, maxPerUser: config.sseMaxConnectionsPerUser, connections, slots, logger });\n"
M=[
('거절하지 않음',[(I,"  if (accountChanged) throw","  if (false) throw")]),
('쓰기만 거절',[(I,"  if (accountChanged) throw","  if (accountChanged && type !== 'query') throw")]),
('조회만 거절',[(I,"  if (accountChanged) throw","  if (accountChanged && type === 'query') throw")]),
('밝히지 않으면 거절',[(T,"meantFor !== undefined && ","")]),
('빈 값은 밝히지 않은 것으로 봄',[(T,"meantFor !== undefined && ","!!meantFor && ")]),
('SSE는 거절하지 않음',[(E,"if (isMeantForAnotherAccount({ c, userId }))","if (false)")]),
('SSE가 신호 이름을 틀림',[(E,"event: SYNC_ACCOUNT_CHANGED_EVENT","event: SYNC_CHANGE_EVENT")]),
('SSE가 자리를 잡은 뒤에 거절',[(E,SSE+SEAT,SEAT+SSE)]),
('401로 거절',[(I,"[DOMAIN_ERROR_CODES.ACCOUNT_CHANGED]: 'CONFLICT'","[DOMAIN_ERROR_CODES.ACCOUNT_CHANGED]: 'UNAUTHORIZED'")]),
('세션보다 계정을 먼저 봄',[(B+'trpc/context.ts',"userId !== null && isMeantForAnotherAccount({ c, userId })","isMeantForAnotherAccount({ c, userId: userId ?? '' })"),(I,NOUSER+"\n"+THROW,THROW+"\n"+NOUSER)]),
('확인하지 못한 세션만 계정을 먼저 봄',[(B+'trpc/context.ts',"userId !== null && isMeantForAnotherAccount({ c, userId })","(userId !== null || session.status === 'unverifiable') && isMeantForAnotherAccount({ c, userId: userId ?? '' })"),(I,NOUSER+"\n"+THROW,THROW+"\n"+NOUSER)]),
('SSE가 세션보다 계정을 먼저 봄',[(B+'modules/auth/middleware.ts',"    if (session.status !== 'live') {","    if (session.status !== 'live' && c.req.query('account')) return c.text('event: account-changed\\n\\n');\n    if (session.status !== 'live') {")]),
('로그아웃도 막음',[(I,"export const publicProcedure = t.procedure.use(domainErrorMapper).use(globalRateLimit);","export const publicProcedure = t.procedure.use(domainErrorMapper).use(globalRateLimit).use(({ ctx, next }) => { if (ctx.accountChanged) throw new DomainError(DOMAIN_ERROR_CODES.ACCOUNT_CHANGED); return next(); });")]),
('비밀번호 변경이 빠짐',[(A,"changePassword: protectedProcedure","changePassword: publicProcedure")]),
('모든 기기 로그아웃이 빠짐',[(A,"logoutAll: protectedProcedure","logoutAll: publicProcedure")]),
('계정 삭제가 빠짐',[(A,"deleteAccount: protectedProcedure","deleteAccount: publicProcedure")]),
('프로젝트 하나 조회가 빠짐',[(K,"    project: protectedProcedure","    project: publicProcedure"),(K,"import { protectedProcedure, router }","import { protectedProcedure, publicProcedure, router }")]),
('업무 수정이 빠짐',[(K,"    update: protectedProcedure","    update: publicProcedure"),(K,"import { protectedProcedure, router }","import { protectedProcedure, publicProcedure, router }")]),
('SSE가 모두의 변경을 알림',[(E,"sync.subscribe(userId, listener)","sync.subscribe('all', listener)"),(B+'platform/sync-broker.ts',"const set = this.listeners.get(userId);\n    if (!set) return;","const set = this.listeners.get('all');\n    if (!set) return;")]),
('id를 통째로 표시로',[(S+'user.ts',"userId.slice(-8)","userId")]),
('id의 앞 8자(만든 때)를 표시로',[(S+'user.ts',"userId.slice(-8)","userId.slice(0, 8)")]),
('R1 쿠키 요청은 견주지 않음',[(T,"  const meantFor =","  if (!c.req.header('Authorization')) return false;\n  const meantFor =")]),
('R1 X-Client: native일 때만 견줌',[(T,"  const meantFor =","  if (c.req.header('X-Client') !== 'native') return false;\n  const meantFor =")]),
('R1 tRPC만 쿠키 요청을 통과시킴',[(B+'trpc/context.ts',"accountChanged: userId !== null &&","accountChanged: userId !== null && c.req.header('Authorization') !== undefined &&")]),
('R1 SSE만 쿠키 요청을 통과시킴',[(E,"if (isMeantForAnotherAccount({ c, userId }))","if (c.req.header('Authorization') && isMeantForAnotherAccount({ c, userId }))")]),
('Bearer 요청은 견주지 않음',[(T,"  const meantFor =","  if (c.req.header('Authorization')) return false;\n  const meantFor =")]),
('S1 SSE만 빈 값을 통과시킴',[(E,"if (isMeantForAnotherAccount({ c, userId }))","if (c.req.query('account') && isMeantForAnotherAccount({ c, userId }))")]),
('S2 조회의 거절이 읽기 차례 뒤로',[(I,THROW,"  const refuse = () => { throw new DomainError(DOMAIN_ERROR_CODES.ACCOUNT_CHANGED); };\n  if (accountChanged) return type === 'query' ? readTurns.run(userId, async () => refuse()) : refuse();")]),
]
def run(): return subprocess.run(CMD,shell=True,capture_output=True,text=True)
r=run(); print('바꾸기 전','통과' if r.returncode==0 else '실패 '+r.stdout[-6000:],flush=True)
for name,edits in M:
    olds={p:open(p).read() for p,_,_ in edits}
    for p,a,b in edits:
        s=open(p).read(); assert a in s,(name,a); open(p,'w').write(s.replace(a,b,1))
    r=run()
    for p,s in olds.items(): open(p,'w').write(s)
    f=[l.strip()[:120] for l in r.stdout.splitlines() if l.startswith('(fail)')]
    print('CAUGHT' if r.returncode else 'SURVIVED',name,'|',len(f),'|',' ## '.join(f[:2]),flush=True)
print('repeat',[run().returncode for _ in range(15)])
