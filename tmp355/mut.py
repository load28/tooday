import subprocess,sys,re,os
which,part=sys.argv[1],sys.argv[2]; only=set(map(int,part[1:].split(','))) if part[0]=='=' else None; k,n=(0,1) if only else map(int,part.split('/'))
os.chdir('apps/bff')
I='src/index.ts';R='src/revoke-user-sessions.ts';P='src/app.ts';A='src/modules/auth/';L='src/platform/'
C='config.'
left=[
('풀 크기에 readsPerUser',I,"poolSize: config.pgPoolSize","poolSize: config.readsPerUser"),
('SSE 상한에 readsPerUser',I,"new ConnectionLimiter(config.sseMaxConnectionsPerUser)","new ConnectionLimiter(config.readsPerUser)"),
('업무 상한에 프로젝트 상한',I,"config.quotas.tasksPerUser","config.quotas.projectsPerUser"),
('프로젝트 상한에 업무 상한',I,"config.quotas.projectsPerUser","config.quotas.tasksPerUser"),
('읽기 차례 수에 SSE 상한',P,"concurrency: deps.config.readsPerUser","concurrency: deps.config.sseMaxConnectionsPerUser"),
('읽기 대기에 응답 상한',P,"deps.config.pgTimeouts.statementTimeoutMs","deps.config.pgTimeouts.queryResponseTimeoutMs"),
('유휴 제한에 예상 Pod 수',I,"idleTimeout: runtime.idleTimeoutSeconds","idleTimeout: runtime.expectedReplicas"),
('준비 점검 주소에 JWT 비밀',I,"  url: config.databaseUrl,\n  answerWithinMs","  url: config.jwtSecret,\n  answerWithinMs"),
('SIGINT 안 받음',I,"process.on('SIGINT', () => void shutdown('SIGINT'));",""),
('유휴 제한 빠뜨림',I,"  idleTimeout: runtime.idleTimeoutSeconds,\n",""),
]
old=[
('컷오프 캐시에 액세스 수명',I,"ttlMs: config.sessionCutoffCacheTtlMs","ttlMs: config.accessTtlMs"),
('액세스 수명에 유휴 수명',I,"ttlMs: config.accessTtlMs","ttlMs: config.refreshIdleTtlMs"),
('서명 비밀에 이메일 비밀',I,"  secret: "+C+"jwtSecret,","  secret: "+C+"emailHashSecret,"),
('이전 비밀에 이메일 비밀',I,"config.jwtSecretPrevious","config.emailHashSecret"),
('유휴에 절대',I,"idleTtlMs: config.refreshIdleTtlMs","idleTtlMs: config.refreshAbsoluteTtlMs"),
('절대에 유휴',I,"absoluteTtlMs: config.refreshAbsoluteTtlMs","absoluteTtlMs: config.refreshIdleTtlMs"),
('유예에 유휴',I,"reuseGraceMs: config.refreshReuseGraceMs","reuseGraceMs: config.refreshIdleTtlMs"),
('드레인에 종료 상한',I,"drainDelayMs: runtime.shutdownDrainDelayMs","drainDelayMs: runtime.shutdownTimeoutMs"),
('SSE 나눠 닫기에 드레인',I,"sseCloseSpreadMs: runtime.shutdownSseSpreadMs","sseCloseSpreadMs: runtime.shutdownDrainDelayMs"),
('종료 상한에 드레인',I,"timeoutMs: runtime.shutdownTimeoutMs","timeoutMs: runtime.shutdownDrainDelayMs"),
('해시 동시 수에 대기 수',I,"concurrency: config.passwordHash.concurrency","concurrency: config.passwordHash.queueLimit"),
('해시 대기 수에 동시 수',I,"queueLimit: config.passwordHash.queueLimit","queueLimit: config.passwordHash.concurrency"),
('예상 Pod 수에 유휴 제한',I,"expectedReplicas: runtime.expectedReplicas","expectedReplicas: runtime.idleTimeoutSeconds"),
('Redis 연결에 DB 주소',I,"createRedisConnections(config.redisUrl","createRedisConnections(config.databaseUrl"),
('브로커에 DB 주소',I,"redisUrl: config.redisUrl","redisUrl: config.databaseUrl"),
('Redis 확인에 DB 주소',I,"assertRedisCredentials(config.redisUrl","assertRedisCredentials(config.databaseUrl"),
('이메일 해시에 JWT 비밀',P,"deps.config.emailHashSecret","deps.config.jwtSecret"),
('도구: 컷오프 캐시에 액세스 수명',R,"ttlMs: config.sessionCutoffCacheTtlMs","ttlMs: config.accessTtlMs"),
('도구: 유휴에 절대',R,"idleTtlMs: config.refreshIdleTtlMs","idleTtlMs: config.refreshAbsoluteTtlMs"),
('도구: 절대에 유휴',R,"absoluteTtlMs: config.refreshAbsoluteTtlMs","absoluteTtlMs: config.refreshIdleTtlMs"),
('도구: 유예에 유휴',R,"reuseGraceMs: config.refreshReuseGraceMs","reuseGraceMs: config.refreshIdleTtlMs"),
('도구: Redis에 DB 주소',R,"createRedisClient(config.redisUrl","createRedisClient(config.databaseUrl"),
]
def swap(f,name,obj,new): return (f'다른 설정을 넘김: {name}',f,f"{name}({obj}",f"{name}({new}")
new=[swap(I,x,'config','runtime') for x in ('createBoundedPasswordHasher','assertRedisCredentials','createRedisConnections','createSessionCutoffCache','createAccessTokenService','createRefreshTokenStore','createSyncBroker')]+[
swap(I,'createRateLimiters','runtime','config'),swap(I,'createShutdown','runtime','config'),
swap(P,'createEmailHasher','deps.config','deps.config.quotas'),
swap(R,'createRedisConnections','config','config.pgTimeouts'),swap(R,'createSessionCutoffCache','config','config.pgTimeouts'),swap(R,'createRefreshTokenStore','config','config.pgTimeouts'),
('일부러 덮어씀',I,"createSessionCutoffCache(config,","createSessionCutoffCache({ ...config, sessionCutoffCacheTtlMs: config.accessTtlMs },"),
('안: 유휴에 절대',A+'refresh-token-store.ts',"idleTtlMs: config.refreshIdleTtlMs","idleTtlMs: config.refreshAbsoluteTtlMs"),
('안: 절대에 유휴',A+'refresh-token-store.ts',"absoluteTtlMs: config.refreshAbsoluteTtlMs","absoluteTtlMs: config.refreshIdleTtlMs"),
('안: 유예에 유휴',A+'refresh-token-store.ts',"reuseGraceMs: config.refreshReuseGraceMs","reuseGraceMs: config.refreshIdleTtlMs"),
('안: 유예를 0으로',A+'refresh-token-store.ts',"reuseGraceMs: config.refreshReuseGraceMs","reuseGraceMs: 0"),
('안: Redis만 유예 0',A+'refresh-token-store.ts',"RedisRefreshTokenStore({ redis, ...lifetimes }","RedisRefreshTokenStore({ redis, ...lifetimes, reuseGraceMs: 0 }"),
('안: SQL만 유휴에 절대',A+'refresh-token-store.ts',"SqlRefreshTokenStore({ db: conn, ...lifetimes }","SqlRefreshTokenStore({ db: conn, ...lifetimes, idleTtlMs: lifetimes.absoluteTtlMs }"),
('안: 캐시 LRU 두 배',A+'session-cutoff-cache.ts',"ttlMs: sessionCutoffCacheTtlMs","ttlMs: sessionCutoffCacheTtlMs * 2"),
('안: 캐시 Redis 두 배',A+'session-cutoff-cache.ts',"(redis, sessionCutoffCacheTtlMs)","(redis, sessionCutoffCacheTtlMs * 2)"),
('안: 서명을 이전 비밀로',A+'access-token.ts',"}, jwtSecret, ALG)","}, jwtSecretPrevious ?? jwtSecret, ALG)"),
('안: 검증에 이전 비밀 안 씀',A+'access-token.ts',"? [jwtSecret, jwtSecretPrevious]","? [jwtSecret]"),
('안: 드레인에 종료 상한',L+'shutdown.ts',"deps.sleep(shutdownDrainDelayMs)","deps.sleep(shutdownTimeoutMs)"),
('안: 로그의 드레인에 종료 상한',L+'shutdown.ts',"drainDelayMs: shutdownDrainDelayMs","drainDelayMs: shutdownTimeoutMs"),
('안: SSE 나눠 닫기에 드레인',L+'shutdown.ts',"spreadMs: shutdownSseSpreadMs","spreadMs: shutdownDrainDelayMs"),
('안: 종료 상한에 나눠 닫기',L+'shutdown.ts',"deps.sleep(shutdownTimeoutMs)","deps.sleep(shutdownSseSpreadMs)"),
('안: 해시 동시 수에 대기 수',A+'password.ts',"{ ...passwordHash, maxWaitMs }","{ ...passwordHash, concurrency: passwordHash.queueLimit, maxWaitMs }"),
('안: 해시 대기 수에 동시 수',A+'password.ts',"{ ...passwordHash, maxWaitMs }","{ ...passwordHash, queueLimit: passwordHash.concurrency, maxWaitMs }"),
('안: 나누는 수 1',L+'rate-limit/create.ts',"fallbackLimitDivisor: expectedReplicas","fallbackLimitDivisor: 1"),
('도구: 연결을 안 닫음',R,"  redisConnections.closeAll();\n",""),
]
M=(old if which=='old' else new)+left
def sh(c,t): 
    try: return subprocess.run(c,shell=True,capture_output=True,text=True,errors='replace',timeout=t)
    except subprocess.TimeoutExpired: return None
for i,(name,f,a,b) in enumerate(M):
    if (i not in only) if only else i%n!=k: continue
    src=open(f).read()
    if a not in src: print(f'## [{which}] 못 찾음: {name}',flush=True); continue
    open(f,'w').write(src.replace(a,b,1))
    try:
        t=sh('bunx --no-install tsc --noEmit',120); errs=[l for l in t.stdout.splitlines() if 'error TS' in l]
        if errs: print(f'## [{which}] 타입: {name} | {errs[0][:140]}',flush=True); continue
        r=sh('NO_COLOR=1 bun test src',420)
        if r is None: print(f'## [{which}] 테스트(안 끝남): {name}',flush=True); continue
        bad=sorted({re.sub(r' \[[\d.]+ms\]','',l.strip())[:130] for l in (r.stdout+r.stderr).splitlines() if '(fail)' in l})
        print(f"## [{which}] {'테스트' if r.returncode else '살아남음'}: {name} | {len(bad)} | {' // '.join(bad[:3])}",flush=True)
    finally: open(f,'w').write(src)
