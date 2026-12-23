import subprocess,re
R='apps/bff/src/'
C='trpc/context.ts'; I='trpc/init.ts'; A='modules/auth/router.ts'; M='modules/auth/adapters/'
RET="retryIdempotent(() => refreshTokens.revoke(presented), retryWindow)"
L=[
('메모리 폐기가 다른 세션까지',M+'memory.ts',"if (current) this.revokeSession(current.sessionId);","if (current) await this.revokeAllForUser(current.userId);"),
('SQL 폐기가 다른 세션까지',M+'sql.ts',"if (sessionId) await this.revokeSession(sessionId);","if (sessionId) await this.revokeAll();"),
('Redis 폐기가 다른 세션까지',M+'redis.ts',"if (stored) await this.revokeSession(stored.sessionId);","if (stored) await this.revokeAllForUser(stored.userId);"),
]
APP='src/session-store-outage.test.ts src/auth-abuse.test.ts src/account-mismatch.test.ts src/app.test.ts src/trpc'
STORE='src/modules/auth/adapters'
def run(name):
    T=STORE if ' 폐기가 ' in name else APP
    o=subprocess.run(f'cd apps/bff && bun test {T} 2>&1',shell=True,capture_output=True,text=True,errors='replace').stdout
    f=[l for l in o.splitlines() if l.startswith('(fail)')]
    print(f'## {"잡음" if f else "살아남음"} {name}: {len(f)} {[x[7:90] for x in f[:3]] if f else re.findall(r"[0-9]+ (?:pass|fail|skip)",o)}',flush=True)
def types(name):
    o=subprocess.run('cd apps/bff && bunx --no-install tsc --noEmit 2>&1',shell=True,capture_output=True,text=True).stdout
    e=[l for l in o.splitlines() if 'error TS' in l]
    print(f'## 타입 {name}: 오류 {len(e)} {e[:2]}',flush=True)
def each(ms,fn):
    for n,p,a,b in ms:
        s=open(R+p).read()
        if s.count(a)!=1: print('## 적용 못 함',n,s.count(a),flush=True); continue
        open(R+p,'w').write(s.replace(a,b).replace('import { protectedProcedure, router }','import { protectedProcedure, publicProcedure, sessionProcedure, router }')); fn(n); open(R+p,'w').write(s)
run('기준 폐기가 저장소')
each(L,run)
