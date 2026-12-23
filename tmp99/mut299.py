import subprocess,sys
I='apps/bff/src/index.ts'
M=[('세션 컷오프 캐시의 로거',"sessionCutoffCache, { logger });","sessionCutoffCache);"),
('비밀번호 해시 동시성 제한',"new SqlUserStore(db, passwordHasher)","new SqlUserStore(db)"),
('이전 서명 키',"  previousSecret: config.jwtSecretPrevious,\n",""),
('동시 갱신 유예',"  reuseGraceMs: config.refreshReuseGraceMs,\n",""),
('예상 Pod 수',"  expectedReplicas: runtime.expectedReplicas,\n",""),
('업무 쿼터',"new SqlTaskStore(db, config.quotas.tasksPerUser)","new SqlTaskStore(db)"),
('프로젝트 쿼터',"new SqlProjectStore(db, config.quotas.projectsPerUser)","new SqlProjectStore(db)")]
R='apps/bff/src/'
H=[('안쪽: Redis 저장소에 유예를 안 넘김',R+'modules/auth/refresh-token-store.ts',"new RedisRefreshTokenStore({ redis, idleTtlMs, absoluteTtlMs, reuseGraceMs })","new RedisRefreshTokenStore({ redis, idleTtlMs, absoluteTtlMs })"),
('안쪽: SQL 저장소에 유예를 안 넘김',R+'modules/auth/refresh-token-store.ts',"new SqlRefreshTokenStore({ db: conn, idleTtlMs, absoluteTtlMs, reuseGraceMs })","new SqlRefreshTokenStore({ db: conn, idleTtlMs, absoluteTtlMs })"),
('안쪽: 나누는 수를 안 넘김',R+'platform/rate-limit/create.ts',"        fallbackLimitDivisor: expectedReplicas,\n",""),
('안쪽: 나누는 수를 1로',R+'platform/rate-limit/create.ts',"fallbackLimitDivisor: expectedReplicas,","fallbackLimitDivisor: Math.min(1, expectedReplicas),"),
('폐기 명령: 유예를 뺌',R+'revoke-user-sessions.ts',"  reuseGraceMs: config.refreshReuseGraceMs,\n",""),
('폐기 명령: 로거를 뺌',R+'revoke-user-sessions.ts',"  { logger },\n","  {},\n"),
('다시 선택: 로거',R+'modules/auth/session-cutoff-cache.ts',"  logger: Pick<Logger, 'warn' | 'error'>;\n  /** 테","  logger?: Pick<Logger, 'warn' | 'error'>;\n  /** 테"),
('다시 선택: 이전 키',R+'modules/auth/access-token.ts',"  previousSecret: string | null;","  previousSecret?: string | null;"),
('다시 선택: 유예(고르는 곳)',R+'modules/auth/refresh-token-store.ts',"  reuseGraceMs,\n}: Create","  reuseGraceMs = 0,\n}: Create"),
('다시 선택: 예상 Pod 수',R+'platform/rate-limit/create.ts',"  expectedReplicas: number;","  expectedReplicas?: number;"),
('다시 선택: 업무 상한',R+'modules/task/adapters/sql.ts',"@TASK",""),
('다시 선택: 프로젝트 상한',R+'modules/task/adapters/sql.ts',"@PROJECT",""),
('설정 형식을 다시 선택: 이전 키',R+'platform/config/secrets.ts',"  jwtSecretPrevious: string | null;","  jwtSecretPrevious?: string | null;"),
('설정 형식을 다시 선택: 유예',R+'platform/config/session.ts',"  refreshReuseGraceMs: number;","  refreshReuseGraceMs?: number;")]
part=int(sys.argv[2]); parts=int(sys.argv[3])
old=open(I).read()
for i,(n,a,b) in enumerate(M):
    if i%parts!=part: continue
    assert a in old,n
    open(I,'w').write(old.replace(a,b,1))
    t=subprocess.run('cd apps/bff && bun run typecheck 2>&1',shell=True,capture_output=True,text=True)
    errs=[l[:140] for l in t.stdout.splitlines() if 'error TS' in l]
    line=f"타입 검사 {'잡음 '+' ## '.join(errs[:2]) if t.returncode else '통과'}"
    if sys.argv[1]=='main' and not t.returncode:
        r=subprocess.run('scripts/ci/bff-test-no-skip.sh 2>&1',shell=True,capture_output=True,text=True)
        f=[l[:120] for l in r.stdout.splitlines() if l.startswith('(fail)')]
        line+=f" | BFF 테스트 {'잡음' if r.returncode else '모두 통과'} {f[:3]}"
    print(n,'를 index.ts에서 뺌:',line,flush=True)
open(I,'w').write(old)

def swap(n,f,a,b):
    s=open(f).read()
    if a in('@TASK','@PROJECT'):
        i=[k for k in range(len(s)) if s.startswith('private readonly quota: number',k)]
        assert len(i)==2; k=i[1 if a=='@TASK' else 0]; e=len('private readonly quota: number')
        return s, s[:k+e]+' = 10'+s[k+e:]
    if '유예(고르는 곳)' in n: s2=s.replace(a,b,1).replace('  reuseGraceMs: number;','  reuseGraceMs?: number;',1); assert s2!=s; return s,s2
    assert a in s,n
    return s,s.replace(a,b,1)
if sys.argv[1]=='new':
  for n,f,a,b in H:
    s,m=swap(n,f,a,b); open(f,'w').write(m)
    t=subprocess.run('cd apps/bff && bun run typecheck 2>&1',shell=True,capture_output=True,text=True)
    errs=[l[:140] for l in t.stdout.splitlines() if 'error TS' in l]
    line='타입 검사 잡음 '+' ## '.join(errs[:2]) if t.returncode else '타입 검사 통과'
    if not t.returncode:
        r=subprocess.run('scripts/ci/bff-test-no-skip.sh 2>&1',shell=True,capture_output=True,text=True)
        line+=f" | BFF 테스트 {'잡음' if r.returncode else '모두 통과'} {[l[:120] for l in r.stdout.splitlines() if l.startswith('(fail)')][:3]}"
    print(n,':',line,flush=True); open(f,'w').write(s)
