import subprocess,sys
W='apps/web/src/'
web='cd apps/web && NO_COLOR=1 bun --no-install run test 2>&1'
R=W+'router.tsx';T=W+'app/trpc.ts';E=W+'app/task-events.ts';A=W+'entities/auth/server-cache.ts';C=W+'entities/task/cache-session.ts';F=W+'entities/task/change-feed.ts';G=W+'entities/task/aggregate-retry.ts';X=W+'shared/trpc-error.ts'
dev=[
('표본 요청이 계정을 밝히지 않음',[(T,"clientAt(accountUrl(TRPC_ENDPOINT, userId))","clientAt(bffUrl(TRPC_ENDPOINT))")]),
('표본 SSE를 닫지 않음',[(E,"      source.close();\n      onAccountChanged","      onAccountChanged")]),
('표본 갱신 뒤만 계정을 빠뜨림',[(T,"    return unauthorized;\n  }\n  return fetchBff(input, init);","    return unauthorized;\n  }\n  return fetchBff(String(input).replace(/account=[^&]*&?/, ''), init);")]),
('표본 SSR 누설',[(T,"export function createTrpc(): TrpcContext {","let shared: string | undefined;\nexport function createTrpc(): TrpcContext {"),(T,"rpcFor: (userId) => clientAt(accountUrl(TRPC_ENDPOINT, userId))","rpcFor: (userId) => clientAt(accountUrl(TRPC_ENDPOINT, (shared ??= userId)))")]),
('표본 이어받은 캐시',[(C,"transportFor(initial.userId)","transportFor('')")]),
('표본 변경 피드 재시도',[(F," || isAccountChanged(reason)","")]),
('표본 집계 재시도',[(G," && !isAccountChanged(error)","")]),
('표본 없음도 바뀐 것으로',[(A,"if (userId && user && userId !== user.id)","if (userId && userId !== user?.id)")]),
]
mine=[
('라우터: 비밀번호 변경만 계정을 안 밝힘',[(R,"rpcFor(userId).auth.changePassword","rpcFor('').auth.changePassword")]),
('라우터: 계정 삭제만 계정을 안 밝힘',[(R,"rpcFor(userId).auth.deleteAccount","rpcFor('').auth.deleteAccount")]),
('라우터: 모든 기기 로그아웃만 계정을 안 밝힘',[(R,"rpcFor(userId).auth.logoutAll","rpcFor('').auth.logoutAll")]),
('라우터: 비밀번호 변경이 계정 없이 나감(형 넓힘)',[(T,"'getCurrentUser' | 'login'","'getCurrentUser' | 'changePassword' | 'login'"),(R,"rpcFor(userId).auth.changePassword","sessionRpc.changePassword")]),
('라우터: 계정 삭제가 계정 없이 나감(형 넓힘)',[(T,"'getCurrentUser' | 'login'","'getCurrentUser' | 'deleteAccount' | 'login'"),(R,"rpcFor(userId).auth.deleteAccount","sessionRpc.deleteAccount")]),
('라우터: 사용자 확인의 알림만 버림',[(R,"    accountChanged: reopenPage,","    accountChanged: () => {},")]),
('라우터: SSE가 빈 계정',[(R,"subscribeTaskEvents({ userId, ","subscribeTaskEvents({ userId: '', ")]),
('라우터: SSE 알림에 로그인 화면으로',[(R,"onAccountChanged: reopenPage }","onAccountChanged: leaveForLogin }")]),
('모든 409를 계정이 바뀐 것으로(가입의 이메일 중복 포함)',[(X,"hasAppErrorCode(error, APP_ERROR_CODES.ACCOUNT_CHANGED);","hasTrpcErrorCode(error, TRPC_ERROR_CODES.conflict);")]),
('id를 통째로 실음',[(T,"[ACCOUNT_PARAM]: accountTag(userId)","[ACCOUNT_PARAM]: userId")]),
('라우터: 업무 전송이 첫 사용자를 붙듦',[(R,"  function taskTransportFor(userId: string): TaskTransport {\n    const { task } = rpcFor(userId);","  let first: ReturnType<typeof rpcFor> | undefined;\n  function taskTransportFor(userId: string): TaskTransport {\n    first ??= rpcFor(userId);\n    const { task } = first;")]),
('캐시 세션: 사용자가 바뀌어도 앞 전송을 씀',[(C,"  let current: TaskServerCache | undefined;","  let current: TaskServerCache | undefined;\n  let kept: TaskTransport | undefined;"),(C,"createTaskServerCache(userId, transportFor(userId), { realtime })","createTaskServerCache(userId, (kept ??= transportFor(userId)), { realtime })")]),
('SSE: 다시 붙을 때만 계정을 빠뜨림',[(E,"  const connect = () => {\n    source = new EventSource(accountUrl(SYNC_EVENTS_PATH, userId)","  let opened = 0;\n  const connect = () => {\n    opened += 1;\n    source = new EventSource(accountUrl(SYNC_EVENTS_PATH, opened > 1 ? '' : userId)")]),
('조회의 거절만 알림',[(T,"if (isAccountChanged(error)) accountChanged","if (op.type === 'query' && isAccountChanged(error)) accountChanged")]),
('쓰기의 거절만 알림',[(T,"if (isAccountChanged(error)) accountChanged","if (op.type === 'mutation' && isAccountChanged(error)) accountChanged")]),
('알린 뒤 앞 계정으로 남김(기억을 안 바꿈)',[(A,"      if (userId && user && userId !== user.id) transport.accountChanged();","      if (userId && user && userId !== user.id) {\n        transport.accountChanged();\n        return [{ id: 'current', user }];\n      }")]),
]
P=W+'app/reopen-page.ts'
again=[
('SSE: 갱신 뒤 다시 붙을 때만 계정을 안 밝힘(주소에서 뺌)',[(E,"  const connect = () => {\n    source = new EventSource(accountUrl(SYNC_EVENTS_PATH, userId)","  let opened = 0;\n  const connect = () => {\n    opened += 1;\n    const url = accountUrl(SYNC_EVENTS_PATH, userId);\n    source = new EventSource(opened > 1 ? (url.split('?')[0] ?? url) : url")]),
('SSE: 갱신 뒤 다시 붙을 때만 쿠키를 안 실음',[(E,"  const connect = () => {\n","  let opened = 0;\n  const connect = () => {\n    opened += 1;\n"),(E,"{ withCredentials: true }","{ withCredentials: opened === 1 }")]),
('SSE: 갱신 뒤 다시 붙으면 계정 신호를 듣지 않음',[(E,"  const connect = () => {\n","  let opened = 0;\n  const connect = () => {\n    opened += 1;\n"),(E,"      source.close();\n      onAccountChanged();","      source.close();\n      if (opened === 1) onAccountChanged();")]),
('캐시 세션: 사용자가 바뀌어도 앞 전송을 씀',[x for x in mine if x[0].startswith('캐시 세션')][0][1]),
('라우터: 업무 전송이 첫 사용자를 붙듦',[x for x in mine if x[0].startswith('라우터: 업무 전송')][0][1]),
('쓰기의 거절만 알림',[(T,"if (hasAppErrorCode(error, APP_ERROR_CODES.ACCOUNT_CHANGED)) accountChanged","if (op.type === 'mutation' && hasAppErrorCode(error, APP_ERROR_CODES.ACCOUNT_CHANGED)) accountChanged")]),
('주소를 기록에 남김',[(P,"location.replace(","location.assign(")]),
('SSE: 갱신을 기다렸다 붙을 때만 계정을 안 밝힘',[(E,"        refreshedOnce = false;\n        connect();","        refreshedOnce = false;\n        userId = '';\n        connect();")]),
]
k,n=int(sys.argv[1]),int(sys.argv[2]); M=again[k::n]
def run():
    r=subprocess.run(web,shell=True,capture_output=True,text=True); return r
r=run(); print('@@ 바꾸기 전','통과' if r.returncode==0 else '실패'+r.stdout[-3000:],flush=True)
for name,edits in M:
    olds={p:open(p).read() for p,_,_ in edits}
    for p,a,b in edits:
        s=open(p).read(); assert a in s,(name,a); open(p,'w').write(s.replace(a,b,1))
    r=run(); f=[l.strip()[:170] for l in r.stdout.splitlines() if l.strip().startswith('FAIL')]
    t=''
    if r.returncode==0:
        c=subprocess.run('cd apps/web && bun --no-install run typecheck 2>&1',shell=True,capture_output=True,text=True); t=' 타입 '+('통과' if c.returncode==0 else '실패 '+' '.join(l for l in c.stdout.splitlines() if 'error' in l)[:300])
    for p,s in olds.items(): open(p,'w').write(s)
    print('@@','CAUGHT' if r.returncode else 'SURVIVED',name,'|',len(set(f)),'|',' ## '.join(sorted(set(f))[:2]),t,flush=True)
