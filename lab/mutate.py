import re, subprocess, sys
A='apps/bff/src/modules/auth/'
W,R,S,M,U=A+'renew-session.ts',A+'adapters/redis.ts',A+'adapters/sql.ts',A+'adapters/memory.ts',A+'router.ts'
READ="  const cutoff = userId === null ? null : await users.getSessionCutoff(userId);\n"
ROT="  const rotated = await refreshTokens.rotate(presented, { onReuseDetected });\n"
NUL="  if (!rotated) return null;\n"
JUDGE="cutoff?.exists && !isIssuedBeforeCutoff(Math.floor(rotated.sessionCreatedAt / 1000), cutoff.validAfterSeconds)"
MUT=[
('바꾼 뒤에 읽기',W,READ+"\n"+ROT+NUL,ROT+NUL+READ),
('읽기와 바꾸기를 함께 시작',W,READ+"\n"+ROT,"  const [cutoff, rotated] = await Promise.all([userId === null ? null : users.getSessionCutoff(userId), refreshTokens.rotate(presented, { onReuseDetected })]);\n"),
('읽기 실패를 무효화 없음으로 보기',W,"await users.getSessionCutoff(userId);","await users.getSessionCutoff(userId).catch(() => ({ exists: true, validAfterSeconds: null }));"),
('읽기 실패면 거절하기',W,"await users.getSessionCutoff(userId);","await users.getSessionCutoff(userId).catch(() => null);"),
('사용자를 못 찾으면 바로 끝내기',W,READ,"  if (userId === null) return null;\n"+READ),
('모르는 토큰에도 읽기',W,READ,"  const cutoff = await users.getSessionCutoff(userId ?? '');\n"),
('무효화 시각을 보지 않기',W,JUDGE,"cutoff?.exists"),
('사용자가 없어도 주기',W,JUDGE,JUDGE.replace("cutoff?.exists &&","cutoff &&")),
('읽지 않은 채 바뀌어도 주기',W,JUDGE,"!cutoff || ("+JUDGE+")"),
('초와 밀리초 섞기',W,"Math.floor(rotated.sessionCreatedAt / 1000)","rotated.sessionCreatedAt"),
('거절해도 폐기하지 않기',W,"  await refreshTokens.revoke(rotated.token);\n",""),
('재사용을 알리지 않기',W,"rotate(presented, { onReuseDetected })","rotate(presented)"),
('메모리: 바뀐 토큰도 찾기',M,"stored && stored.supersededAt === null ? stored.userId","stored ? stored.userId"),
('Redis: 바뀐 토큰도 찾기',R,"stored && !stored.superseded ? stored.userId","stored ? stored.userId"),
('SQL: 바뀐 토큰도 찾기',S,"      .where('token_hash', '=', hashRefreshToken(token))\n      .where('superseded_at', 'is', null)\n","      .where('token_hash', '=', hashRefreshToken(token))\n"),
('Redis: 바뀐 토큰으로 로그아웃하면 폐기하지 않기',R,"if (stored) await","if (stored && !stored.superseded) await"),
('라우터: 읽기 실패를 401로 바꾸기',U,"await renewSession({","await ((deps: Parameters<typeof renewSession>[0]) => renewSession(deps).catch(() => null))({"),
('라우터: 거절해도 쿠키를 지우지 않기',U,"      if (!session) {\n        ctx.clearAuthCookies();\n        throw new DomainError(DOMAIN_ERROR_CODES.UNAUTHENTICATED);\n      }\n      const tokens = await tokenPairFor(session);\n      ctx.setAuthCookies(tokens);\n      return ctx.isNativeClient ? { ok: true, ...tokens }","      if (!session) {\n        throw new DomainError(DOMAIN_ERROR_CODES.UNAUTHENTICATED);\n      }\n      const tokens = await tokenPairFor(session);\n      ctx.setAuthCookies(tokens);\n      return ctx.isNativeClient ? { ok: true, ...tokens }"),
]
CMD='cd apps/bff && bun test src/modules/auth src/app.test.ts src/change-password.test.ts src/auth-abuse.test.ts src/revoke-user-sessions.test.ts'
def run(label):
    r=subprocess.run(CMD,shell=True,capture_output=True,text=True)
    out=re.sub(r'\x1b\[[0-9;]*m','',r.stdout+r.stderr)
    fails=list(dict.fromkeys(re.findall(r'\(fail\)\s+(.{0,150})',out)))
    summ=re.findall(r'^\s*(\d+ (?:pass|skip|fail))$',out,re.M)
    print(f"[{'생존' if r.returncode==0 else '잡음'}] {label} {summ} {fails[:4]}",flush=True)
    return r.returncode,out
if '--check' in sys.argv:
    for n,f,a,b in MUT:
        c=open(f).read().count(a); print(c,n); assert c==1 and a!=b
    sys.exit()
shard,of=int(sys.argv[1]),int(sys.argv[2])
code,out=run('기준')
if code: print(out[-6000:]); sys.exit(1)
if shard==0:
    subprocess.run(f'git show origin/main:{U} > {U}',shell=True,check=True); run('main의 라우터(옛 코드)'); subprocess.run(['git','checkout',U],check=True)
for i,(n,f,a,b) in enumerate(MUT):
    if i%of!=shard: continue
    s=open(f).read(); assert s.count(a)==1
    open(f,'w').write(s.replace(a,b)); run(n); open(f,'w').write(s)
