import subprocess,sys,os
R='src/modules/auth/adapters/redis.ts'; T='src/modules/auth/refresh-token.ts'
TESTS=['src/modules/auth/adapters/redis.test.ts','src/modules/auth/refresh-token.test.ts']
K="  if redis.call('EXISTS', sessionPrefix .. id) == 0 then redis.call('SREM', userKey, id) end\n"
EXT="  if redis.call('PTTL', t.userKey) < t.absolutePx then redis.call('PEXPIRE', t.userKey, t.absolutePx) end\n"
M=[
('폐기할 때 목록에서 안 뺌',R,"  redis.call('SREM', userKey, sessionId)\n",""),
('폐기할 때 목록을 통째로 지움',R,"redis.call('SREM', userKey, sessionId)","redis.call('DEL', userKey)"),
('재사용 때만 다른 id',R,"revokeSession(sessKey, ARGV[8], userKey, st.sessionId)\n  return { 'reuse'","revokeSession(sessKey, ARGV[8], userKey, '')\n  return { 'reuse'"),
('만료 때만 다른 id',R,"revokeSession(sessKey, ARGV[8], userKey, st.sessionId)\n  return { 'expired'","revokeSession(sessKey, ARGV[8], userKey, '')\n  return { 'expired'"),
('로그아웃 때만 다른 목록',R,"[this.sessionKey(sessionId), this.userSessionsKey(userId)],\n      [TOKEN_PREFIX","[this.sessionKey(sessionId), this.userSessionsKey('')],\n      [TOKEN_PREFIX"),
('로그인 때 안 거름',R,K,""),
('로그인 때 산 것을 거름',R,"== 0 then redis.call('SREM', userKey, id)","== 1 then redis.call('SREM', userKey, id)"),
('로그인 때 목록을 다 봄',R,"redis.call('SRANDMEMBER', userKey, checkCount)","redis.call('SMEMBERS', userKey)"),
('한 번에 하나만 봄',R,"SESSIONS_CHECKED_PER_ISSUE = 100","SESSIONS_CHECKED_PER_ISSUE = 1"),
('같은 것을 거듭 뽑음',R,"redis.call('SRANDMEMBER', userKey, checkCount)","redis.call('SRANDMEMBER', userKey, -checkCount)"),
('다른 접두사로 살아 있는지 봄',R,"        SESSION_PREFIX,\n        String(SESSIONS_CHECKED","        TOKEN_PREFIX,\n        String(SESSIONS_CHECKED"),
('목록 만료를 늘 새로 씀',R,EXT,"  redis.call('PEXPIRE', t.userKey, t.absolutePx)\n"),
('목록 만료를 안 씀',R,EXT,""),
('세션 만료를 안 씀',R,"  redis.call('PEXPIRE', t.sessKey, t.absolutePx)\n",""),
('토큰의 만료를 절대 만료로',R,"String(Math.max(1, expiresAt - now))","String(Math.max(1, absoluteExpiresAt - now))"),
('이미 지난 만료를 그대로 보냄',R,"String(Math.max(1, expiresAt - now))","String(expiresAt - now)"),
('절대 만료로 안 자름',T,"Math.min(now + idleTtlMs, absoluteExpiresAt),\n    absoluteExpiresAt,","now + idleTtlMs,\n    absoluteExpiresAt,"),
('세션에 토큰을 안 넣음',R,"redis.call('SADD', t.sessKey, t.hash)","redis.call('SADD', t.sessKey, 'x')"),
('목록에 안 넣음',R,"  redis.call('SADD', t.userKey, t.sessionId)\n",""),
('모두 폐기가 목록을 마저 지움',R,"      await this.revokeSession({ userId, sessionId });\n    }\n","      await this.revokeSession({ userId, sessionId });\n    }\n    await this.redis.send('DEL', [this.userSessionsKey(userId)]);\n"),
('발급을 명령 둘로',R,"    return issued;","    await this.redis.send('PEXPIRE', [this.userSessionsKey(userId), String(this.absoluteTtlMs)]);\n    return issued;"),
('사라진 세션도 갱신함',R,"if redis.call('EXISTS', sessKey) == 0 then return { 'revoked', raw, '0' } end\n",""),
]
k,n=map(int,(sys.argv[1] if len(sys.argv)>1 else '0/1').split('/')); bad=0
for i,(name,f,a,b) in enumerate(M):
    if i%n!=k: continue
    s=open(f).read()
    if s.count(a)!=1: print('## 못 찾음',name,s.count(a)); bad=1; continue
    open(f,'w').write(s.replace(a,b))
    try: r=subprocess.run(['bun','test',*TESTS],capture_output=True,text=True,env={**os.environ,'NO_COLOR':'1'},timeout=60)
    finally: open(f,'w').write(s)
    fails=[l.strip()[:110] for l in (r.stdout+r.stderr).splitlines() if '(fail)' in l]
    print('## '+('잡음' if r.returncode else '살아남음'),name,len(fails),' // '.join(fails[:2]),flush=True)
sys.exit(bad)
