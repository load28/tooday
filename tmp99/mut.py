import subprocess,sys
B='apps/bff/src/';W='apps/web/src/';S='packages/shared/src/'
bff='(cd packages/shared && bun test src/user.test.ts 2>&1) && cd apps/bff && bun test src/account-mismatch.test.ts 2>&1'
web='cd apps/web && bunx vitest run src/app src/entities/auth src/features/auth src/router.test.ts 2>&1'
T296=[
('거절하지 않음',[(B+'trpc/init.ts',"  if (accountChanged) throw","  if (false) throw")]),
('쓰기만 거절',[(B+'trpc/init.ts',"  if (accountChanged) throw","  if (accountChanged && type !== 'query') throw")]),
('조회만 거절',[(B+'trpc/init.ts',"  if (accountChanged) throw","  if (accountChanged && type === 'query') throw")]),
('밝히지 않으면 거절',[(B+'modules/auth/token.ts',"meantFor !== undefined && ","")]),
('빈 값은 밝히지 않은 것으로 봄',[(B+'modules/auth/token.ts',"meantFor !== undefined && ","!!meantFor && ")]),
('SSE는 거절하지 않음',[(B+'sync-events.ts',"if (isMeantForAnotherAccount({ c, userId }))","if (false)")]),
('SSE가 신호 이름을 틀림',[(B+'sync-events.ts',"event: SYNC_ACCOUNT_CHANGED_EVENT","event: SYNC_CHANGE_EVENT")]),
('401로 거절',[(B+'trpc/init.ts',"[DOMAIN_ERROR_CODES.ACCOUNT_CHANGED]: 'CONFLICT'","[DOMAIN_ERROR_CODES.ACCOUNT_CHANGED]: 'UNAUTHORIZED'")]),
('로그인이 끝난 요청도 계정이 다르다고 답함',[(B+'trpc/context.ts',"userId !== null && isMeantForAnotherAccount({ c, userId })","isMeantForAnotherAccount({ c, userId: userId ?? '' })"),(B+'trpc/init.ts',"  if (!userId) throw noLiveSessionError(ctx);\n  if (accountChanged) throw new DomainError(DOMAIN_ERROR_CODES.ACCOUNT_CHANGED);","  if (accountChanged) throw new DomainError(DOMAIN_ERROR_CODES.ACCOUNT_CHANGED);\n  if (!userId) throw noLiveSessionError(ctx);")]),
('로그아웃도 막음',[(B+'trpc/init.ts',"export const publicProcedure = t.procedure.use(domainErrorMapper).use(globalRateLimit);","export const publicProcedure = t.procedure.use(domainErrorMapper).use(globalRateLimit).use(({ ctx, next }) => { if (ctx.accountChanged) throw new DomainError(DOMAIN_ERROR_CODES.ACCOUNT_CHANGED); return next(); });")]),
('id를 통째로 표시로',[(S+'user.ts',"userId.slice(-8)","userId")]),
('id의 앞 8자(만든 때)를 표시로',[(S+'user.ts',"userId.slice(-8)","userId.slice(0, 8)")]),
]
T297=[
('요청이 계정을 밝히지 않음',[(W+'app/trpc.ts',"clientAt(accountUrl(TRPC_ENDPOINT, userId))","clientAt(bffUrl(TRPC_ENDPOINT))")]),
('SSE가 계정을 밝히지 않음',[(W+'app/task-events.ts',"accountUrl(SYNC_EVENTS_PATH, userId)","accountUrl(SYNC_EVENTS_PATH, '')")]),
('거절을 알리지 않음',[(W+'app/trpc.ts',"APP_ERROR_CODES.ACCOUNT_CHANGED)) accountChanged.notify()","APP_ERROR_CODES.ACCOUNT_CHANGED)) void 0")]),
('모든 오류를 계정이 바뀐 것으로',[(W+'app/trpc.ts',"if (hasAppErrorCode(error, APP_ERROR_CODES.ACCOUNT_CHANGED)) accountChanged","if (hasAppErrorCode(error, APP_ERROR_CODES.ACCOUNT_CHANGED) || error) accountChanged")]),
('새로 여는 대신 로그인 화면으로',[(W+'router.tsx',"  onAccountChanged(reopenPage);","  onAccountChanged(leaveForLogin);")]),
('SSE의 알림을 듣지 않음',[(W+'app/task-events.ts',"      onAccountChanged();\n","")]),
('SSE를 닫지 않음',[(W+'app/task-events.ts',"      source.close();\n      onAccountChanged","      onAccountChanged")]),
('라우터가 SSE 알림을 버림',[(W+'router.tsx',"onAccountChanged: reopenPage }","onAccountChanged: () => {} }")]),
('다시 물어 다른 사용자여도 그대로',[(W+'entities/auth/server-cache.ts',"      if (userId && user && userId !== user.id) transport.accountChanged();\n","")]),
('없음도 계정이 바뀐 것으로',[(W+'entities/auth/server-cache.ts',"if (userId && user && userId !== user.id)","if (userId && userId !== user?.id)")]),
('처음 안 것도 계정이 바뀐 것으로',[(W+'entities/auth/server-cache.ts',"if (userId && user && userId !== user.id)","if (user && userId !== user.id)")]),
('모든 기기 로그아웃이 아는 계정을 밝히지 않음',[(W+'entities/auth/server-cache.ts',"transport.logoutAll(userId ?? NO_USER_ID,","transport.logoutAll(NO_USER_ID,")]),
('비밀번호 변경이 아는 계정을 밝히지 않음',[(W+'entities/auth/server-cache.ts',"transport.changePassword(userId ?? NO_USER_ID,","transport.changePassword(NO_USER_ID,")]),
('계정 삭제가 아는 계정을 밝히지 않음',[(W+'entities/auth/server-cache.ts',"transport.deleteAccount(userId ?? NO_USER_ID,","transport.deleteAccount(NO_USER_ID,")]),
('S2 물어서 안 계정을 기억하지 않음',[(W+'entities/auth/server-cache.ts',"      userId = user?.id;\n","")]),
('S2 로그인한 계정을 기억하지 않음',[(W+'entities/auth/server-cache.ts',"    userId = user.id;\n","")]),
('S2 비우지 않음',[(W+'entities/auth/server-cache.ts',"    userId = undefined;\n","")]),
('S2 서버 렌더의 계정을 기억하지 않음',[(W+'entities/auth/server-cache.ts',"      userId = initial.rows[0]?.user?.id;\n","")]),
]
which=sys.argv[1]; M,cmd=(T296,bff) if which=='296' else (T297,web)
r=subprocess.run(cmd,shell=True,capture_output=True,text=True); print('바꾸기 전','통과' if r.returncode==0 else '실패'+r.stdout[-3500:],flush=True)
for name,edits in M:
    olds={p:open(p).read() for p,_,_ in edits}
    for p,a,b in edits:
        s=open(p).read(); assert a in s,(name,a); open(p,'w').write(s.replace(a,b,1))
    r=subprocess.run(cmd,shell=True,capture_output=True,text=True)
    for p,s in olds.items(): open(p,'w').write(s)
    f=[l.strip()[:110] for l in r.stdout.splitlines() if l.startswith('(fail)') or l.strip().startswith('FAIL')]
    print('CAUGHT' if r.returncode else 'SURVIVED',name,'|',len(f),'|',' ## '.join(f[:2]),flush=True)
