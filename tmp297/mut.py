import subprocess,sys
B='apps/bff/src/';W='apps/web/src/';S='packages/shared/src/'
#bff='(cd packages/shared && bun test src/user.test.ts 2>&1) && cd apps/bff && bun test src/account-mismatch.test.ts 2>&1'
web='cd apps/web && NO_COLOR=1 bunx vitest run src/app src/entities src/features/auth src/router.test.ts 2>&1'
T297=[
('요청이 계정을 밝히지 않음',[(W+'app/trpc.ts',"clientAt(accountUrl(TRPC_ENDPOINT, userId))","clientAt(bffUrl(TRPC_ENDPOINT))")]),
('SSE가 계정을 밝히지 않음',[(W+'app/task-events.ts',"accountUrl(SYNC_EVENTS_PATH, userId)","accountUrl(SYNC_EVENTS_PATH, '')")]),
('거절을 알리지 않음',[(W+'app/trpc.ts',"if (hasAppErrorCode(error, APP_ERROR_CODES.ACCOUNT_CHANGED)) accountChanged.notify()","if (hasAppErrorCode(error, APP_ERROR_CODES.ACCOUNT_CHANGED)) void 0")]),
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
('SSE가 쿠키를 싣지 않음',[(W+'app/task-events.ts',"{ withCredentials: true }","{ withCredentials: false }")]),
('갱신 뒤 다시 보내는 요청만 계정을 빠뜨림',[(W+'app/trpc.ts',"    return unauthorized;\n  }\n  return fetchBff(input, init);","    return unauthorized;\n  }\n  return fetchBff(String(input).replace(/account=[^&]*&?/, ''), init);")]),
('갱신 뒤 다시 보내는 요청만 쿠키를 빠뜨림',[(W+'app/trpc.ts',"    return unauthorized;\n  }\n  return fetchBff(input, init);","    return unauthorized;\n  }\n  return fetch(input, init);")]),
('처음 안 계정을 모두가 나눠 씀(SSR 누설)',[(W+'app/trpc.ts',"export function createTrpc(): TrpcContext {","let shared: string | undefined;\nexport function createTrpc(): TrpcContext {"),(W+'app/trpc.ts',"rpcFor: (userId) => clientAt(accountUrl(TRPC_ENDPOINT, userId))","rpcFor: (userId) => clientAt(accountUrl(TRPC_ENDPOINT, (shared ??= userId)))")]),
('마지막에 안 계정을 모두가 나눠 씀(SSR 누설)',[(W+'app/trpc.ts',"export function createTrpc(): TrpcContext {","let shared = '';\nexport function createTrpc(): TrpcContext {"),(W+'app/trpc.ts',"rpcFor: (userId) => clientAt(accountUrl(TRPC_ENDPOINT, userId)),","rpcFor: (userId) => { shared = userId; return createTRPCClient<AppRouter>({ links: [reportAccountChanged, responseFreeErrors, httpLink({ url: bffUrl(TRPC_ENDPOINT), fetch: (input, init) => fetchWithRefresh(String(input).replace('?', '?' + ACCOUNT_PARAM + '=' + accountTag(shared) + '&'), init, sessionLost.notify) })] }); },")]),
('첫 사용자의 캐시가 다음 계정에도 앞 계정을 밝힘',[(W+'entities/task/cache-session.ts',"createTaskServerCache(userId, transportFor(userId), { realtime })","createTaskServerCache(userId, transportFor(''), { realtime })")]),
('서버 렌더로 이어받은 캐시가 계정을 밝히지 않음',[(W+'entities/task/cache-session.ts',"transportFor(initial.userId)","transportFor('')")]),
('변경 피드가 거절된 뒤에도 다시 시도',[(W+'entities/task/change-feed.ts'," || reason instanceof AccountChangedError","")]),
('집계가 거절된 뒤에도 다시 시도',[(W+'entities/task/aggregate-retry.ts'," && !(error instanceof AccountChangedError)","")]),
('변경 피드가 거절을 알리지 않음',[(W+'entities/task/change-feed.ts',"    if (!canPull()) return;\n    error","    if (!canPull() || reason instanceof AccountChangedError) return;\n    error")]),
('변경 피드가 어떤 실패도 다시 시도하지 않음',[(W+'entities/task/change-feed.ts',"retryTimer || reason instanceof AccountChangedError","true")]),
('스냅샷은 포트의 오류로 바꾸지 않음',[(W+'router.tsx',"readTasks(task.snapshot.query(scope, { signal }))","task.snapshot.query(scope, { signal })")]),
('변경은 포트의 오류로 바꾸지 않음',[(W+'router.tsx',"readTasks(task.changes.query(request, { signal }))","task.changes.query(request, { signal })")]),
('프로젝트 집계은 포트의 오류로 바꾸지 않음',[(W+'router.tsx',"readTasks(task.projects.query(undefined, { signal }))","task.projects.query(undefined, { signal })")]),
('인사이트은 포트의 오류로 바꾸지 않음',[(W+'router.tsx',"readTasks(task.insights.query(input, { signal }))","task.insights.query(input, { signal })")]),
('커서 만료를 계정이 바뀐 것으로',[(W+'router.tsx',"return new SyncCursorExpiredError(","return new AccountChangedError(")]),
('다시 붙은 SSE만 계정을 빠뜨림',[(W+'app/task-events.ts',"  const connect = () => {\n    source = new EventSource(accountUrl(SYNC_EVENTS_PATH, userId), { withCredentials: true });","  let again = false;\n  const connect = () => {\n    const first = !again;\n    again = true;\n    source = new EventSource(accountUrl(SYNC_EVENTS_PATH, first ? userId : ''), { withCredentials: true });")]),
('다시 붙은 SSE만 쿠키를 빠뜨림',[(W+'app/task-events.ts',"  const connect = () => {\n    source = new EventSource(accountUrl(SYNC_EVENTS_PATH, userId), { withCredentials: true });","  let again = false;\n  const connect = () => {\n    const first = !again;\n    again = true;\n    source = new EventSource(accountUrl(SYNC_EVENTS_PATH, userId), { withCredentials: first });")]),
('다시 붙은 SSE만 알리지 않음',[(W+'app/task-events.ts',"  const connect = () => {\n    source = new EventSource(accountUrl(SYNC_EVENTS_PATH, userId), { withCredentials: true });","  let again = false;\n  const connect = () => {\n    const first = !again;\n    again = true;\n    source = new EventSource(accountUrl(SYNC_EVENTS_PATH, userId), { withCredentials: true });"),(W+'app/task-events.ts',"      onAccountChanged();","      if (first) onAccountChanged();")]),
('다시 붙은 SSE만 닫지 않음',[(W+'app/task-events.ts',"  const connect = () => {\n    source = new EventSource(accountUrl(SYNC_EVENTS_PATH, userId), { withCredentials: true });","  let again = false;\n  const connect = () => {\n    const first = !again;\n    again = true;\n    source = new EventSource(accountUrl(SYNC_EVENTS_PATH, userId), { withCredentials: true });"),(W+'app/task-events.ts',"      source.close();\n      onAccountChanged","      if (first) source.close();\n      onAccountChanged")]),
('갈아탄 뒤에도 앞 계정의 전송(캐시)',[(W+'entities/task/cache-session.ts',"  let current: TaskServerCache | undefined;","  let current: TaskServerCache | undefined;\n  let transport: TaskTransport | undefined;"),(W+'entities/task/cache-session.ts',"transportFor(userId), { realtime }","(transport ??= transportFor(userId)), { realtime }")]),
('갈아탄 뒤에도 앞 계정의 전송(라우터)',[(W+'router.tsx',"  function taskTransportFor(","  let client: ReturnType<typeof rpcFor> | undefined;\n  function taskTransportFor("),(W+'router.tsx',"const { task } = rpcFor(userId);","const { task } = (client ??= rpcFor(userId));")]),
('보던 주소를 그대로 다시 엶',[(W+'app/reopen-page.ts',"location.replace(import.meta.env.BASE_URL)","location.reload()")]),
('앞 계정의 주소를 기록에 남김',[(W+'app/reopen-page.ts',"location.replace(","location.assign(")]),
]
k,n=map(int,sys.argv[1:3]); M,cmd=T297[k::n],web
r=subprocess.run(cmd,shell=True,capture_output=True,text=True); print('바꾸기 전','통과' if r.returncode==0 else '실패'+r.stdout[-3500:],flush=True)
for name,edits in M:
    olds={p:open(p).read() for p,_,_ in edits}
    for p,a,b in edits:
        s=open(p).read(); assert a in s,(name,a); open(p,'w').write(s.replace(a,b,1))
    r=subprocess.run(cmd,shell=True,capture_output=True,text=True)
    for p,s in olds.items(): open(p,'w').write(s)
    f=[l.strip()[:200] for l in r.stdout.splitlines() if l.startswith('(fail)') or l.strip().startswith('FAIL')]
    print('CAUGHT' if r.returncode else 'SURVIVED',name,'|',len(f),'|',' ## '.join(sorted(set(f))[:3]),flush=True)
