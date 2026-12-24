import sys,subprocess
A='src/modules/auth/'
def cookie(): return [('src/app.ts','cookieName: deps.config.accessCookieName','cookieName: deps.config.refreshCookieName')]
M={
'cookie':('requireAuth에 리프레시 쿠키 이름',cookie()),
'exp':('액세스 수명 두 배',[(A+'access-token.ts','issuedMs + accessTtlMs)','issuedMs + accessTtlMs * 2)')]),
'redisabs':('Redis만 절대에 유휴',[(A+'refresh-token-store.ts','new RedisRefreshTokenStore({ redis, ...lifetimes }','new RedisRefreshTokenStore({ redis, ...lifetimes, absoluteTtlMs: lifetimes.idleTtlMs }')]),
'sqlgrace':('SQL만 유예 0',[(A+'refresh-token-store.ts','new SqlRefreshTokenStore({ db: conn, ...lifetimes }','new SqlRefreshTokenStore({ db: conn, ...lifetimes, reuseGraceMs: 0 }')]),
'nullprev':('이전 비밀 없이도 넘긴 앱 조립',[('src/index.ts','createAccessTokenService(config)','createAccessTokenService({ ...config, jwtSecretPrevious: null })')]),
}
T='src/resource-protection.test.ts'
QT=[(T,"{ passwordHash: { concurrency: 2, queueLimit: 2 } }","{ passwordHash: { concurrency: 2, queueLimit: 3 } }"),
(T,"const accepted = [1, 2, 3, 4].map","const accepted = [1, 2, 3, 4, 7].map"),
(T,"    await until(() => gate.waiting === 2);\n    gate.releaseAll();\n    const results","    await until(() => gate.waiting === 2);\n    gate.releaseAll();\n    await until(() => gate.waiting === 1);\n    gate.releaseAll();\n    const results"),
(T,"toEqual([200, 200, 200, 200]);","toEqual([200, 200, 200, 200, 200]);")]
QM=[(A+'password.ts','{ ...passwordHash, maxWaitMs }','{ ...passwordHash, queueLimit: passwordHash.concurrency, maxWaitMs }')]
M['qtest']=('대기 수 3으로 고친 테스트(변이 없음)',QT); M['qmut']=('대기 수 3 테스트 + 대기에 동시 수',QT+QM)
name,edits=M[sys.argv[1]]
for f,a,b in edits:
    s=open(f).read(); assert s.count(a)==1,(f,a,s.count(a)); open(f,'w').write(s.replace(a,b))
t=subprocess.run('bun run typecheck',shell=True,capture_output=True,text=True)
print('## 타입',name,t.returncode,(t.stdout+t.stderr)[-300:] if t.returncode else '')
r=subprocess.run('NO_COLOR=1 bun test src',shell=True,capture_output=True,text=True,errors='replace')
o=r.stdout+r.stderr
print('## 테스트',name,r.returncode,[l[:140] for l in o.splitlines() if l.startswith('(fail)')][:8],[l for l in o.splitlines() if l.strip().endswith((' pass',' fail',' skip'))])
