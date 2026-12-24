import subprocess,os
R='src/modules/auth/adapters/redis.ts'; T='src/modules/auth/refresh-token.ts'
TESTS=['src']
S="redis.call('SRANDMEMBER', userKey, checkCount)"
K="  if redis.call('EXISTS', sessionPrefix .. id) == 0 then redis.call('SREM', userKey, id) end\n"
E="if redis.call('PTTL', t.userKey) < t.absolutePx then redis.call('PEXPIRE', t.userKey, t.absolutePx) end"
F="  for _, hash in ipairs(redis.call('SMEMBERS', sessKey)) do\n"
M=[
('대조: 바꾸지 않음',R,"SESSIONS_CHECKED_PER_ISSUE = 100","SESSIONS_CHECKED_PER_ISSUE = 100",False),
('무작위 대신 앞의 100개만',R,"for _, id in ipairs("+S+") do\n"+K+"end","for i, id in ipairs(redis.call('SMEMBERS', userKey)) do\n  if i > tonumber(checkCount) then break end\n"+K+"end",True),
('무작위 대신 SSCAN 첫 쪽만',R,S,"redis.call('SSCAN', userKey, '0', 'COUNT', checkCount)[2]",True),
('사라진 것 하나만 빼고 멈춤',R,K,"  if redis.call('EXISTS', sessionPrefix .. id) == 0 then redis.call('SREM', userKey, id) break end\n",True),
('목록이 100개 넘으면 안 봄',R,"for _, id in ipairs("+S+") do","for _, id in ipairs(redis.call('SCARD', userKey) <= 2 * tonumber(checkCount) and "+S+" or {}) do",True),
('목록 만료를 처음 한 번만',R,E,"if redis.call('PTTL', t.userKey) < 0 then redis.call('PEXPIRE', t.userKey, t.absolutePx) end",True),
('목록 만료를 줄이기만',R,E,"local p = redis.call('PTTL', t.userKey) if p < 0 or p > t.absolutePx then redis.call('PEXPIRE', t.userKey, t.absolutePx) end",True),
('목록 만료를 idle로',R,E,"if redis.call('PTTL', t.userKey) < tonumber(t.px) then redis.call('PEXPIRE', t.userKey, t.px) end",True),
('세션 만료를 idle로',R,"redis.call('PEXPIRE', t.sessKey, t.absolutePx)","redis.call('PEXPIRE', t.sessKey, t.px)",True),
('이미 사라진 세션은 목록에서 안 뺌',R,"  redis.call('DEL', sessKey)\n  redis.call('SREM', userKey, sessionId)\n","  if redis.call('DEL', sessKey) == 1 then redis.call('SREM', userKey, sessionId) end\n",True),
('로그아웃만 목록에서 안 뺌',R,"if (stored) await this.revokeSession(stored);","if (stored) await this.revokeSession({ ...stored, userId: '' });",True),
('갱신 스크립트만 옛 코드로',R,"  revokeSession(sessKey, ARGV[8], userKey, st.sessionId)\n  return { 'reuse'","  revokeSession(sessKey, ARGV[8], '', st.sessionId)\n  return { 'reuse'",True),
('갱신이 목록 만료를 idle로',R,"userKey = userKey, absolutePx = absolute - now,","userKey = userKey, absolutePx = px,",True),
('갱신이 다른 사용자 목록에',R,"local userKey = ARGV[7] .. st.userId","local userKey = ARGV[7]",True),
('모두 로그아웃이 첫 실패까지 한꺼번에',R,"    for (const sessionId of await this.redis.smembers(this.userSessionsKey(userId))) {\n      await this.revokeSession({ userId, sessionId });\n    }","    const ids = await this.redis.smembers(this.userSessionsKey(userId));\n    if (ids.length > 0) await this.redis.srem(this.userSessionsKey(userId), ...ids);\n    for (const sessionId of ids) await this.revokeSession({ userId, sessionId });",True),
('발급이 KEYS 순서를 바꿈',R,"local tokenKey, sessKey, userKey = unpack(KEYS)","local tokenKey, userKey, sessKey = unpack(KEYS)",True),
('발급 만료를 자르지 않되 Redis만 자름',R,"String(Math.max(1, expiresAt - now))","String(Math.max(1, Math.min(this.idleTtlMs, absoluteExpiresAt - now)))",False),
('돌려주는 값만 안 자름',R,"    return issued;\n","    return { ...issued, expiresAt: now + this.idleTtlMs };\n",True),
('sessionCreatedAt 빠뜨림',R,"superseded: false, sessionCreatedAt };","superseded: false };",True),
]
import sys
for i,(name,f,a,b,_) in enumerate(M):
    if i not in map(int,sys.argv[1].split(',')): continue
    s=open(f).read()
    if s.count(a)!=1: print('## 못 찾음',name,s.count(a)); continue
    open(f,'w').write(s.replace(a,b))
    try: r=subprocess.run(['bun','test',*TESTS],capture_output=True,text=True,env={**os.environ,'NO_COLOR':'1'},timeout=400)
    finally: open(f,'w').write(s)
    fails=[l.strip()[:150] for l in (r.stdout+r.stderr).splitlines() if '(fail)' in l]
    print('## '+('잡음' if r.returncode else '살아남음'),name,len(set(fails)),' // '.join(sorted(set(fails))[:2]),flush=True)
