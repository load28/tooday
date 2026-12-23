import subprocess, sys
R = 'apps/bff/src/'
I = R + 'index.ts'
V = R + 'revoke-user-sessions.ts'
STORE = R + 'modules/auth/refresh-token-store.ts'
GRACE = ('    reuseGraceMs,\n', '    reuseGraceMs = 0,\n')
GRACE_T = ('    reuseGraceMs: number;\n', '    reuseGraceMs?: number;\n')
Q = '    private readonly quota: number,\n'
def quota(s, nth):
    i = -1
    for _ in range(nth): i = s.index(Q, i + 1)
    return s[:i] + Q.replace('number,', 'number = 10,') + s[i + len(Q):]
def rep(*pairs):
    def f(s):
        for a, b in pairs:
            assert a in s, a
            s = s.replace(a, b, 1)
        return s
    return f
M = [
 ('index: 컷오프 캐시 로거를 뺌(빈 옵션)', I, rep(('sessionCutoffCache, { logger });', 'sessionCutoffCache, {});'))),
 ('index: 컷오프 캐시 옵션을 통째로 뺌', I, rep(('sessionCutoffCache, { logger });', 'sessionCutoffCache);'))),
 ('index: 이전 키를 뺌', I, rep(('  previousSecret: config.jwtSecretPrevious,\n', ''))),
 ('index: 유예를 뺌', I, rep(('  reuseGraceMs: config.refreshReuseGraceMs,\n', ''))),
 ('index: 예상 Pod 수를 뺌', I, rep(('  expectedReplicas: runtime.expectedReplicas,\n', ''))),
 ('index: 업무 상한을 뺌', I, rep(('new SqlTaskStore(db, config.quotas.tasksPerUser)', 'new SqlTaskStore(db)'))),
 ('index: 프로젝트 상한을 뺌', I, rep(('new SqlProjectStore(db, config.quotas.projectsPerUser)', 'new SqlProjectStore(db)'))),
 ('index: 해시기를 뺌', I, rep(('new SqlUserStore(db, passwordHasher)', 'new SqlUserStore(db)'))),
 ('index: 이전 키에 undefined', I, rep(('previousSecret: config.jwtSecretPrevious', 'previousSecret: undefined'))),
 ('index: 유예에 undefined', I, rep(('reuseGraceMs: config.refreshReuseGraceMs', 'reuseGraceMs: undefined'))),
 ('index: 예상 Pod 수에 undefined', I, rep(('expectedReplicas: runtime.expectedReplicas', 'expectedReplicas: undefined'))),
 ('index: 로거에 undefined', I, rep(('sessionCutoffCache, { logger });', 'sessionCutoffCache, { logger: undefined });'))),
 ('index: 업무 상한에 undefined', I, rep(('new SqlTaskStore(db, config.quotas.tasksPerUser)', 'new SqlTaskStore(db, undefined)'))),
 ('index: 프로젝트 상한에 undefined', I, rep(('new SqlProjectStore(db, config.quotas.projectsPerUser)', 'new SqlProjectStore(db, undefined)'))),
 ('폐기 명령: 유예를 뺌', V, rep(('  reuseGraceMs: config.refreshReuseGraceMs,\n', ''))),
 ('폐기 명령: 로거를 뺌', V, rep(('  { logger },\n', '  {},\n'))),
 ('안쪽: Redis 저장소에 유예를 안 넘김', STORE, rep(('RedisRefreshTokenStore({ redis, idleTtlMs, absoluteTtlMs, reuseGraceMs })', 'RedisRefreshTokenStore({ redis, idleTtlMs, absoluteTtlMs })'))),
 ('안쪽: SQL 저장소에 유예를 안 넘김', STORE, rep(('SqlRefreshTokenStore({ db: conn, idleTtlMs, absoluteTtlMs, reuseGraceMs })', 'SqlRefreshTokenStore({ db: conn, idleTtlMs, absoluteTtlMs })'))),
 ('안쪽: 나누는 수를 안 넘김', R + 'platform/rate-limit/create.ts', rep(('        fallbackLimitDivisor: expectedReplicas,\n', ''))),
 ('안쪽: 나누는 수를 1로', R + 'platform/rate-limit/create.ts', rep(('fallbackLimitDivisor: expectedReplicas,', 'fallbackLimitDivisor: Math.min(1, expectedReplicas),'))),
 ('다시 선택: 로거', R + 'modules/auth/session-cutoff-cache.ts', rep(("  logger: Pick<Logger, 'warn' | 'error'>;\n  /** 테", "  logger?: Pick<Logger, 'warn' | 'error'>;\n  /** 테"), ('this.logger = options.logger;', 'this.logger = options.logger ?? { warn: () => {}, error: () => {} };'))),
 ('다시 선택: 이전 키', R + 'modules/auth/access-token.ts', rep(('  previousSecret,\n', '  previousSecret = null,\n'), ('  previousSecret: string | null;', '  previousSecret?: string | null;'))),
 ('다시 선택: 유예(고르는 함수)', STORE, rep(('  reuseGraceMs: number;', '  reuseGraceMs?: number;'), ('  reuseGraceMs,\n}: Create', '  reuseGraceMs = 0,\n}: Create'))),
 ('다시 선택: 유예(Redis 저장소)', R + 'modules/auth/adapters/redis.ts', rep(GRACE, GRACE_T)),
 ('다시 선택: 유예(SQL 저장소)', R + 'modules/auth/adapters/sql.ts', rep(GRACE, GRACE_T)),
 ('다시 선택: 예상 Pod 수', R + 'platform/rate-limit/create.ts', rep(('  expectedReplicas,\n}: {', '  expectedReplicas = 1,\n}: {'), ('  expectedReplicas: number;', '  expectedReplicas?: number;'))),
 ('다시 선택: 프로젝트 상한', R + 'modules/task/adapters/sql.ts', lambda s: quota(s, 1)),
 ('다시 선택: 업무 상한', R + 'modules/task/adapters/sql.ts', lambda s: quota(s, 2)),
 ('설정 형식을 다시 선택: 이전 키', R + 'platform/config/secrets.ts', rep(('  jwtSecretPrevious: string | null;', '  jwtSecretPrevious?: string | null;'))),
 ('설정 형식을 다시 선택: 유예', R + 'platform/config/session.ts', rep(('  refreshReuseGraceMs: number;', '  refreshReuseGraceMs?: number;'))),
 ('설정이 이전 키를 안 만듦', R + 'platform/config/secrets.ts', rep(('    jwtSecretPrevious: readPreviousJwtSecret(env, isProduction, jwtSecret),\n', ''))),
 ('설정이 유예를 안 만듦', R + 'platform/config/session.ts', rep(("    refreshReuseGraceMs: readInteger(env, 'BFF_REFRESH_REUSE_GRACE_MS', { fallback: 20 * SECOND_MS, min: 0 }),\n", ''))),
]

C = R + 'modules/auth/session-cutoff-cache.ts'
RL = R + 'platform/rate-limit/create.ts'
if sys.argv[1] in ('half', 'dryhalf'):
  M = [
   ('절반: 로거 옵션 통째에 기본값', C, rep(('options: CachedSessionCutoffUserStoreOptions)', 'options: CachedSessionCutoffUserStoreOptions = { logger: { warn: () => {}, error: () => {} } })'))),
   ('절반: 로거를 받고 안 씀', C, rep(('this.logger = options.logger;', 'this.logger = { warn: () => {}, error: () => {} };'))),
   ('절반: 고르는 함수가 Redis 유예를 0으로', STORE, rep(('RedisRefreshTokenStore({ redis, idleTtlMs, absoluteTtlMs, reuseGraceMs })', 'RedisRefreshTokenStore({ redis, idleTtlMs, absoluteTtlMs, reuseGraceMs: Math.min(0, reuseGraceMs) })'))),
   ('절반: 고르는 함수가 SQL 유예를 0으로', STORE, rep(('SqlRefreshTokenStore({ db: conn, idleTtlMs, absoluteTtlMs, reuseGraceMs })', 'SqlRefreshTokenStore({ db: conn, idleTtlMs, absoluteTtlMs, reuseGraceMs: Math.min(0, reuseGraceMs) })'))),
   ('절반: 이전 키가 undefined도 받음', R + 'modules/auth/access-token.ts', rep(('  previousSecret,\n', '  previousSecret = null,\n'), ('  previousSecret: string | null;', '  previousSecret: string | null | undefined;'))),
   ('절반: 고르는 함수 유예가 undefined도 받음', STORE, rep(('  reuseGraceMs: number;', '  reuseGraceMs: number | undefined;'), ('  reuseGraceMs,\n}: Create', '  reuseGraceMs = 0,\n}: Create'))),
   ('절반: 이전 키의 형식만 선택', R + 'modules/auth/access-token.ts', rep(('  previousSecret: string | null;', '  previousSecret?: string | null;'))),
   ('절반: 예상 Pod 수의 형식만 선택', RL, rep(('  expectedReplicas: number;', '  expectedReplicas?: number;'))),
   ('절반: 이전 키로 검증 안 함', R + 'modules/auth/access-token.ts', rep(('[secret, previousSecret] : [secret];', '[secret] : [secret];'))),
   ('절반: 나누는 수를 하나 작게', RL, rep(('fallbackLimitDivisor: expectedReplicas,', 'fallbackLimitDivisor: expectedReplicas - 1,'))),
   ('절반: 예상 Pod 수를 쓰되 안 나눔', RL, rep(('        fallbackLimitDivisor: expectedReplicas,\n', ''), ('  const onError =', '  void expectedReplicas;\n  const onError ='))),
   ('절반: 상한 둘을 바꿔 넣음', I, rep(('new SqlTaskStore(db, config.quotas.tasksPerUser)', 'new SqlTaskStore(db, config.quotas.projectsPerUser)'), ('new SqlProjectStore(db, config.quotas.projectsPerUser)', 'new SqlProjectStore(db, config.quotas.tasksPerUser)'))),
   ('절반: 이전 키 자리에 null', I, rep(('previousSecret: config.jwtSecretPrevious', 'previousSecret: null'))),
   ('절반: 폐기 명령 로거에 undefined', V, rep(('  { logger },\n', '  { logger: undefined },\n'))),
   ('절반: 폐기 명령 유예에 undefined', V, rep(('reuseGraceMs: config.refreshReuseGraceMs', 'reuseGraceMs: undefined'))),
   ('절반: 폐기 명령 로거 옵션 통째로 뺌', V, rep(('  { logger },\n', ''))),
  ]
mode = {'half': 'new', 'dryhalf': 'dry'}.get(sys.argv[1], sys.argv[1])
def sh(c): return subprocess.run(c, shell=True, capture_output=True, text=True)
def tsc():
    t = sh('cd apps/bff && bun run typecheck 2>&1')
    return t.returncode, [l[:150] for l in t.stdout.splitlines() if 'error TS' in l]
if mode != 'dry':
    print('변이 없음: 타입 검사', tsc(), flush=True)
missed = 0
part, parts = (int(x) for x in (sys.argv[2:4] or ('0', '1')))
for n, f, m in M[part::parts]:
    if mode == 'main' and not n.startswith('index:'): continue
    s = open(f).read(); t = m(s); assert t != s, n
    if mode == 'dry': continue
    open(f, 'w').write(t)
    try:
        code, errs = tsc()
        line = f'타입 검사가 잡음 {len(errs)}건 {errs[:2]}' if code else '타입 검사 통과'
        if not code and mode == 'new':
            r = sh('scripts/ci/bff-test-no-skip.sh 2>&1')
            line += f" | BFF 테스트 {'잡음' if r.returncode else '모두 통과'} {[l[:120] for l in r.stdout.splitlines() if l.startswith('(fail)')][:3]}"
            missed += r.returncode == 0
        print(n, ':', line, flush=True)
    finally: open(f, 'w').write(s)
print('개수', len(M), '놓침', missed, sh('git status --short apps').stdout)
