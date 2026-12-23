import subprocess
B='apps/bff/src/'
CMD='(cd packages/shared && bun test src/user.test.ts 2>&1) && cd apps/bff && bun test src/account-mismatch.test.ts 2>&1'
I=B+'trpc/init.ts';T=B+'modules/auth/token.ts';E=B+'sync-events.ts';A=B+'modules/auth/router.ts';K=B+'modules/task/router.ts';C=B+'trpc/context.ts'
IMP=(K,"import { protectedProcedure, router }","import { protectedProcedure, publicProcedure, router }")
READ="  const meantFor = c.req.query(ACCOUNT_PARAM);\n"
THROW="  if (accountChanged) throw new DomainError(DOMAIN_ERROR_CODES.ACCOUNT_CHANGED);\n"
SSEIF="if (isMeantForAnotherAccount({ c, userId }))"
SSE="""    if (isMeantForAnotherAccount({ c, userId })) {
      return streamSSE(c, (stream) => stream.writeSSE({ event: SYNC_ACCOUNT_CHANGED_EVENT, data: '' }));
    }
"""
SEAT="    const taken = await takeSseSeat({ userId, maxPerUser: config.sseMaxConnectionsPerUser, connections, slots, logger });\n"
M=[
('표본: 쓰기만 거절',[(I,"  if (accountChanged) throw","  if (accountChanged && type !== 'query') throw")]),
('표본: 빈 값은 통과',[(T,"meantFor !== undefined && ","!!meantFor && ")]),
('표본: SSE는 거절하지 않음',[(E,SSEIF,"if (false)")]),
('표본: SSE가 자리를 잡은 뒤 거절',[(E,SSE+SEAT,SEAT+SSE)]),
('표본: 401로 거절',[(I,"[DOMAIN_ERROR_CODES.ACCOUNT_CHANGED]: 'CONFLICT'","[DOMAIN_ERROR_CODES.ACCOUNT_CHANGED]: 'UNAUTHORIZED'")]),
('표본: 확인 못 한 세션만 계정 먼저',[(C,"userId !== null && isMeantForAnotherAccount({ c, userId })","(userId !== null || session.status === 'unverifiable') && isMeantForAnotherAccount({ c, userId: userId ?? '' })"),(I,"  if (!userId) throw noLiveSessionError(ctx);\n"+THROW,THROW+"  if (!userId) throw noLiveSessionError(ctx);\n")]),
('표본: 모든 기기 로그아웃이 빠짐',[(A,"logoutAll: protectedProcedure","logoutAll: publicProcedure")]),
('표본: 업무 수정이 빠짐',[(K,"    update: protectedProcedure","    update: publicProcedure"),IMP]),
('표본: id 앞 8자',[('packages/shared/src/user.ts',"userId.slice(-8)","userId.slice(0, 8)")]),
('더함: 쿠키로 온 요청은 통과(Bearer만 봄)',[(T,READ,"  if (!c.req.header('Authorization')) return false;\n"+READ)]),
('더함: 네이티브 헤더가 있을 때만 봄',[(T,READ,"  if (c.req.header('X-Client') !== 'native') return false;\n"+READ)]),
('더함: tRPC만 쿠키 요청을 통과',[(C,"userId !== null && isMeant","c.req.header('Authorization') !== undefined && userId !== null && isMeant")]),
('다시: SSE만 쿠키 요청을 통과',[(E,SSEIF,"if (c.req.header('Authorization') && isMeantForAnotherAccount({ c, userId }))")]),
('다시: Bearer 요청은 견주지 않음',[(T,READ,"  if (c.req.header('Authorization')) return false;\n"+READ)]),
('더함: 여러 번 실리면 마지막을 봄',[(T,"c.req.query(ACCOUNT_PARAM)","c.req.queries(ACCOUNT_PARAM)?.at(-1)")]),
('더함: SSE만 빈 값을 통과',[(E,SSEIF,"if (c.req.query('account') && isMeantForAnotherAccount({ c, userId }))")]),
('더함: 읽기 차례를 기다린 뒤 거절',[(I,THROW,"  if (accountChanged && type !== 'query') throw new DomainError(DOMAIN_ERROR_CODES.ACCOUNT_CHANGED);\n"),(I,"  const proceed = () => next({ ctx: { userId } });","  const proceed = () => { if (accountChanged) throw new DomainError(DOMAIN_ERROR_CODES.ACCOUNT_CHANGED); return next({ ctx: { userId } }); };")]),
('더함: 신호를 보내고 닫지 않음',[(E,"(stream) => stream.writeSSE({ event: SYNC_ACCOUNT_CHANGED_EVENT, data: '' })","async (stream) => { await stream.writeSSE({ event: SYNC_ACCOUNT_CHANGED_EVENT, data: '' }); await new Promise(() => {}); }")]),
('더함: 로그인과 갱신도 막음',[(I,"export const authEntryProcedure = t.procedure.use(domainErrorMapper);","export const authEntryProcedure = t.procedure.use(domainErrorMapper).use(({ ctx, next }) => { if (ctx.accountChanged) throw new DomainError(DOMAIN_ERROR_CODES.ACCOUNT_CHANGED); return next(); });")]),
('더함: 단건 조회가 빠짐',[(K,"    byId: protectedProcedure","    byId: publicProcedure"),IMP]),
('더함: 앞부분만 맞아도 통과',[(T,"meantFor !== accountTag(userId)","!accountTag(userId).startsWith(meantFor || '-')")]),
]
def run(): return subprocess.run(CMD,shell=True,capture_output=True,text=True)
r=run(); print('바꾸기 전','통과' if r.returncode==0 else '실패 '+r.stdout[-3000:],flush=True)
for name,edits in M:
    olds={p:open(p).read() for p,_,_ in edits}
    for p,a,b in edits:
        s=open(p).read(); assert a in s,(name,a); open(p,'w').write(s.replace(a,b,1))
    r=run()
    for p,s in olds.items(): open(p,'w').write(s)
    f=[l.strip()[:110] for l in r.stdout.splitlines() if l.startswith('(fail)')]
    print('CAUGHT  ' if r.returncode else 'SURVIVED',name,'|',len(f),'|',' ## '.join(f[:2]) or (r.stdout[-300:] if r.returncode else ''),flush=True)
print('되풀이',[run().returncode for _ in range(10)])
