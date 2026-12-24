A='apps/bff/src/modules/auth/adapters/'; R=A+'redis.ts'; S=A+'sql.ts'; M=A+'memory.ts'
TEST='cd apps/bff && NO_COLOR=1 bun test src/modules/auth/adapters'
MUTANTS=[
('세션 만료를 절대 만료로(발급)',R,"value = value, px = tonumber(px),\n  sessKey","value = value, px = tonumber(px) * 2,\n  sessKey"),
('세션 만료를 안 씀',R,"  redis.call('PEXPIRE', t.sessKey, t.px)\n",""),
('세션 만료를 늘리기만 함',R,"  redis.call('PEXPIRE', t.sessKey, t.px)\n","  if redis.call('PTTL', t.sessKey) < t.px then redis.call('PEXPIRE', t.sessKey, t.px) end\n"),
('목록 만료를 줄임',R,"if redis.call('PTTL', t.userKey) < t.px then redis.call('PEXPIRE', t.userKey, t.px) end","redis.call('PEXPIRE', t.userKey, t.px)"),
('갱신 때 안 거름',R,"dropEnded(sessKey, ARGV[8], ARGV[11])\n",""),
('로그인 때 안 거름',R,"dropEnded(userKey, sessionPrefix, checkCount)\n",""),
('산 것을 거름',R,"EXISTS', memberPrefix .. member) == 0","EXISTS', memberPrefix .. member) == 1"),
('다른 접두사로 봄',R,"dropEnded(sessKey, ARGV[8], ARGV[11])","dropEnded(sessKey, ARGV[3], ARGV[11])"),
('한 번에 모두 확인',R,"for _, member in ipairs(redis.call('SRANDMEMBER', setKey, checkCount))","for _, member in ipairs(redis.call('SMEMBERS', setKey))"),
('폐기가 토큰을 안 지움',R,"    redis.call('DEL', tokenPrefix .. hash)\n","    local _ = hash\n"),
('SQL: 절대 만료로 봄',S,"      .where('superseded_at', 'is', null)\n      .where('expires_at', '>', new Date())","      .where('absolute_expires_at', '>', new Date())"),
('SQL: 바뀐 토큰도 셈',S,"      .where('superseded_at', 'is', null)\n      .where('expires_at'","      .where('expires_at'"),
('SQL: 만료를 안 봄',S,"\n      .where('expires_at', '>', new Date())",""),
('메모리: 절대 만료로 봄',M,"record.supersededAt === null && !isRefreshTokenExpired(record, now)","record.absoluteExpiresAt > now"),
('메모리: 만료를 안 봄',M,"record.supersededAt === null && !isRefreshTokenExpired(record, now)","record.supersededAt === null && now > 0"),
]
P="  redis.call('PEXPIRE', t.sessKey, t.px)\n"
MUTANTS += [
('갱신만 절대 만료',R,P,"  redis.call('PEXPIRE', t.sessKey, t.absolutePx or t.px)\n"),
('발급만 절대 만료',R,P,"  redis.call('PEXPIRE', t.sessKey, t.absolutePx or t.px)\n"),
('목록 만료를 안 늘림',R,"if redis.call('PTTL', t.userKey) < t.px then","if redis.call('PTTL', t.userKey) < 0 then"),
('무작위 대신 앞의 100개',R,"for _, member in ipairs(redis.call('SRANDMEMBER', setKey, checkCount)) do","for i, member in ipairs(redis.call('SMEMBERS', setKey)) do if i > tonumber(checkCount) then break end"),
('갱신은 한 개만 확인',R,"dropEnded(sessKey, ARGV[8], ARGV[11])","dropEnded(sessKey, ARGV[8], 1)"),
('SQL: 절대 만료이고 안 바뀐 것',S,"      .where('expires_at', '>', new Date())","      .where('absolute_expires_at', '>', new Date())"),
('SQL: 바뀐 것만 셈',S,"      .where('superseded_at', 'is', null)\n      .where('expires_at'","      .where('superseded_at', 'is not', null)\n      .where('expires_at'"),
('메모리: 만료 전이면 바뀐 토큰도 셈',M,"record.supersededAt === null && !isRefreshTokenExpired(record, now)","!isRefreshTokenExpired(record, now)"),
('메모리: 절대 만료이고 안 바뀐 것',M,"record.supersededAt === null && !isRefreshTokenExpired(record, now)","record.supersededAt === null && record.absoluteExpiresAt > now"),
]

def two(src,edits):
  for a,b in edits:
    assert src.count(a)==1,(a,src.count(a)); src=src.replace(a,b)
  return src
_src=open(R).read(); _b="  redis.call('PEXPIRE', t.sessKey, t.absolutePx or t.px)\n"
MUTANTS=[m for m in MUTANTS if m[0] not in ('갱신만 절대 만료','발급만 절대 만료')]
MUTANTS+=[('갱신만 절대 만료',R,_src,two(_src,[(P,_b),("sessKey = sessKey, sessionId = st.sessionId, userKey = userKey,","sessKey = sessKey, sessionId = st.sessionId, userKey = userKey, absolutePx = absolute - now,")])),
('발급만 절대 만료',R,_src,two(_src,[(P,_b),("sessKey = sessKey, sessionId = sessionId, userKey = userKey,","sessKey = sessKey, sessionId = sessionId, userKey = userKey, absolutePx = 2 * tonumber(px),")]))]

MUTANTS=[m for m in MUTANTS if m[1] in (S,M)]
_s=open(S).read(); _live=_s[_s.index("  async isSessionLive"):_s.index("  async deleteExpired")]
def live(n,a,b):
  assert _live.count(a)==1,(n,a); return (n,S,_live,_live.replace(a,b))
MUTANTS=[
live('SQL: 바뀐 토큰도 셈',"      .where('superseded_at', 'is', null)\n",""),
live('SQL: 바뀐 것만 셈',"'superseded_at', 'is', null","'superseded_at', 'is not', null"),
live('SQL: 만료를 안 봄',"lastTokens.some((row) => !isRowExpired(row, now))","now > 0 && lastTokens.some((row) => row.expires_at)"),
live('SQL: 절대 만료만 봄',"!isRowExpired(row, now)","row.absolute_expires_at.getTime() > now"),
live('SQL: 언제나 만료',"!isRowExpired(row, now)","isRowExpired(row, now)"),
live('SQL: 세션을 안 가림',"      .where('session_id', '=', sessionId)\n",""),
live('SQL: main의 질의',"    return lastTokens.some((row) => !isRowExpired(row, now));","    void lastTokens; return (await this.db.selectFrom('refresh_tokens').select('token_hash').where('session_id', '=', sessionId).where('absolute_expires_at', '>', new Date(now)).execute()).length > 0;"),
('SQL: idle을 안 봄(공통)',S,"{ expiresAt: row.expires_at.getTime(),","{ expiresAt: row.absolute_expires_at.getTime(),"),
('SQL: 갱신이 만료를 안 봄',S,"const expired = isRowExpired(row, now);","const expired = isRowExpired(row, 0);"),
]+[m for m in MUTANTS if m[1]==M]
