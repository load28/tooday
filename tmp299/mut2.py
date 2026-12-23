import subprocess, sys
R='apps/bff/src/'; I=R+'index.ts'
SILENT="{ warn: () => {}, error: () => {} }"
CUT=(R+'modules/auth/session-cutoff-cache.ts','options: CachedSessionCutoffUserStoreOptions) {',f'options: CachedSessionCutoffUserStoreOptions = {{ logger: {SILENT} }}) {{')
KEY=(R+'modules/auth/access-token.ts','  now?: () => number;\n}): AccessTokenService {',"  now?: () => number;\n} = { secret: 's', previousSecret: null, ttlMs: 1 }): AccessTokenService {")
SEL=(R+'modules/auth/refresh-token-store.ts','}: CreateRefreshTokenStoreDeps): RefreshTokenStoreBundle {','}: CreateRefreshTokenStoreDeps = { redis: null, db: undefined as never, idleTtlMs: 1, absoluteTtlMs: 1, reuseGraceMs: 0 }): RefreshTokenStoreBundle {')
RAT=(R+'platform/rate-limit/create.ts','  expectedReplicas: number;\n}): RateLimitersBundle {','  expectedReplicas: number;\n} = { redis: null, logger: { warn: () => {} }, expectedReplicas: 1 }): RateLimitersBundle {')
opts='    onAfterReadUserSessions?: (sessionIds: string[]) => Promise<void>;\n  }) {'
RED=(R+'modules/auth/adapters/redis.ts',opts,opts.replace('  }) {','  } = { redis: undefined as never, idleTtlMs: 1, absoluteTtlMs: 1, reuseGraceMs: 0 }) {'))
SQL=(R+'modules/auth/adapters/sql.ts','    reuseGraceMs: number;\n  }) {','    reuseGraceMs: number;\n  } = { db: undefined as never, idleTtlMs: 1, absoluteTtlMs: 1, reuseGraceMs: 0 }) {')
S=R+'modules/auth/refresh-token-store.ts'
M=[('로거: 옵션 전체의 기본값',[CUT]),
('이전 키: 인자 전체의 기본값 + index에서 뺌',[KEY,(I,'  previousSecret: config.jwtSecretPrevious,\n','')]),
('유예(고르는 함수): 인자 전체의 기본값 + index에서 뺌',[SEL,(I,'  reuseGraceMs: config.refreshReuseGraceMs,\n','')]),
('예상 Pod 수: 인자 전체의 기본값 + index에서 뺌',[RAT,(I,'  expectedReplicas: runtime.expectedReplicas,\n','')]),
('유예(Redis 저장소): 인자 전체의 기본값 + 안쪽으로 안 넘김',[RED,(S,'RedisRefreshTokenStore({ redis, idleTtlMs, absoluteTtlMs, reuseGraceMs })','RedisRefreshTokenStore({ redis, idleTtlMs, absoluteTtlMs })')]),
('유예(SQL 저장소): 인자 전체의 기본값 + 안쪽으로 안 넘김',[SQL,(S,'SqlRefreshTokenStore({ db: conn, idleTtlMs, absoluteTtlMs, reuseGraceMs })','SqlRefreshTokenStore({ db: conn, idleTtlMs, absoluteTtlMs })')])]
def tsc():
    t=subprocess.run('cd apps/bff && bun run typecheck 2>&1',shell=True,capture_output=True,text=True)
    return t.returncode,[l[:170] for l in t.stdout.splitlines() if 'error TS' in l]
dry=len(sys.argv)>1
if not dry: print('변이 없음',tsc())
missed=0
for n,es in M:
    old={f:open(f).read() for f,_,_ in es}
    for f,a,b in es:
        s=open(f).read(); assert s.count(a)==1,(n,a); open(f,'w').write(s.replace(a,b))
    if not dry: r=tsc(); missed+=r[0]==0; print(n,':',r,flush=True)
    for f,s in old.items(): open(f,'w').write(s)
print('놓침',missed)
