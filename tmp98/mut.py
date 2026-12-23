import subprocess
B='apps/bff/src/'
R=B+'platform/retry-read.ts';L=B+'modules/auth/session-liveness.ts';A=B+'app.ts';S=B+'platform/config/session.ts'
M=[('간격을 지키지 않기',R,'asked * everyMs, elapsedMs','elapsedMs, 0'),('다시 묻지 않기',R,'nextMs >= withinMs','true'),('기간 대신 네 번',R,'nextMs >= withinMs','asked >= 4'),('기다리지 않기',R,'await Bun.sleep(nextMs - elapsedMs);',''),
('첫 간격을 빼기',R,'asked * everyMs','(asked - 1) * everyMs'),
('live는 한 번만',L,'retryRead(() => refreshTokens.isSessionLive(claims.sessionId), retryWindow)','refreshTokens.isSessionLive(claims.sessionId)'),
('cutoff는 한 번만',L,'retryRead(() => users.getSessionCutoff(claims.userId), retryWindow)','users.getSessionCutoff(claims.userId)'),
('앱이 설정을 쓰지 않기',A,'deps.config.sessionCheckRetry','{ everyMs: 0, withinMs: 0 }'),
('기간을 2초로',S,'withinMs: 4 * SECOND_MS','withinMs: 2 * SECOND_MS'),('간격을 0.1초로',S,'everyMs: SECOND_MS','everyMs: 100')]
T='src/platform/retry-read.test.ts src/modules/auth/session-liveness.test.ts src/session-store-outage.test.ts src/platform/config.test.ts'
def t():
    r=subprocess.run(f'cd apps/bff && timeout 90 bun test {T} 2>&1 | grep -E "^\\(fail\\)|^ *[0-9]+ (pass|fail)|error:" | cut -c1-140 | head -8',shell=True,capture_output=True,text=True); return r.stdout
print('기준',t())
for n,p,a,b in M:
    s=open(p).read(); assert s.count(a)==1,(n,s.count(a)); open(p,'w').write(s.replace(a,b)); print('##',n); print(t(),flush=True); open(p,'w').write(s)
