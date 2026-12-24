R='apps/bff/src/modules/auth/adapters/redis.ts'
TEST='cd apps/bff && NO_COLOR=1 bun test src/modules/auth/adapters/redis.test.ts'
K=" if redis.call('EXISTS', sessionPrefix .. id) == 0 then redis.call('SREM', userKey, id) end"
MUTANTS=[
('폐기할 때 목록에서 안 뺌',R,"  redis.call('SREM', userKey, sessionId)\n",""),
('폐기할 때 목록을 통째로 지움',R,"redis.call('SREM', userKey, sessionId)","redis.call('DEL', userKey)"),
('재사용 때만 다른 목록',R,"revokeSession(sessKey, ARGV[8], userKey, st.sessionId)\n  return { 'reuse'","revokeSession(sessKey, ARGV[8], userKey, '')\n  return { 'reuse'"),
('만료 때만 다른 목록',R,"revokeSession(sessKey, ARGV[8], userKey, st.sessionId)\n  return { 'expired'","revokeSession(sessKey, ARGV[8], userKey, '')\n  return { 'expired'"),
('로그인 때 안 거름',R,K,""),
('로그인 때 산 것도 거름',R,"== 0 then redis.call('SREM', userKey, id)","== 1 then redis.call('SREM', userKey, id)"),
('목록 만료를 늘 새로 씀',R,"if redis.call('PTTL', t.userKey) < t.absolutePx then redis.call('PEXPIRE', t.userKey, t.absolutePx) end","redis.call('PEXPIRE', t.userKey, t.absolutePx)"),
('목록 만료를 안 씀',R,"  if redis.call('PTTL', t.userKey) < t.absolutePx then redis.call('PEXPIRE', t.userKey, t.absolutePx) end\n",""),
('세션 만료를 안 씀',R,"  redis.call('PEXPIRE', t.sessKey, t.absolutePx)\n",""),
('토큰의 만료를 절대 만료로',R,"String(Math.min(this.idleTtlMs, absolutePx))","String(absolutePx)"),
('토큰의 만료를 절대 만료로 안 자름',R,"String(Math.min(this.idleTtlMs, absolutePx))","String(this.idleTtlMs)"),
('세션에 토큰을 안 넣음',R,"  redis.call('SADD', t.sessKey, t.hash)\n","  redis.call('SADD', t.sessKey, 'x')\n"),
('목록에 안 넣음',R,"  redis.call('SADD', t.userKey, t.sessionId)\n",""),
('모두 폐기가 목록을 마저 지움',R,"      await this.revokeSession({ userId, sessionId });\n    }\n","      await this.revokeSession({ userId, sessionId });\n    }\n    await this.redis.send('DEL', [this.userSessionsKey(userId)]);\n"),
('다른 접두사로 살아 있는지 봄',R,"String(absolutePx), SESSION_PREFIX]","String(absolutePx), TOKEN_PREFIX]"),
]
