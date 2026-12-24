import os
A='apps/bff/src/modules/auth/'
D=A+'session-cutoff-cache/'
TEST=os.environ.get('MUT_TEST','')
CU,LRU,RD,IDX,RT,EU=D+'cached-user-store.ts',D+'lru-cache.ts',D+'redis-cache.ts',A+'session-cutoff-cache.ts',A+'router.ts',A+'end-user-sessions.ts'
SETI='''    await this.inner.setSessionsValidAfter(input);
    await this.writeThrough(input.userId, { exists: true, validAfterSeconds: input.validAfterSeconds });'''
ENDS="      await endAllSessions(ctx, 'auth_account_delete_started');"
CLOSE='    ctx.sseConnections.closeAllForUser(ctx.userId);\n  };'
END='''    await endUserSessions({ users, refreshTokens, userId: ctx.userId, event, requestId: ctx.requestId });
    ctx.sseConnections.closeAllForUser(ctx.userId);'''
REVOKE='        await refreshTokens.revokeAllForUser(ctx.userId);\n        ctx.sseConnections.closeAllForUser(ctx.userId);'
ISSUE='        const session = await issueVerifiedSession({ users, refreshTokens, verified: replaced.verified });\n'
MUTANTS=[
('저장이 실패해도 캐시에 씀(모든 로그아웃)',CU,SETI,'''    try {
      await this.inner.setSessionsValidAfter(input);
    } finally {
      await this.writeThrough(input.userId, { exists: true, validAfterSeconds: input.validAfterSeconds });
    }'''),
('저장이 실패해도 캐시에 씀(계정 삭제)',CU,'const deleted = await this.inner.deleteAccount(input);\n    if (deleted) await','const deleted = await this.inner.deleteAccount(input).catch(async (error) => {\n      await this.writeThrough(input.verified.userId, { exists: false, validAfterSeconds: null });\n      throw error;\n    });\n    if (deleted) await'),
('다른 시각을 캐시에 씀(모든 로그아웃)',CU,'validAfterSeconds: input.validAfterSeconds });','validAfterSeconds: input.validAfterSeconds - 1 });'),
('삭제를 시각으로 씀',CU,'{ exists: false, validAfterSeconds: null }','{ exists: true, validAfterSeconds: 1 }'),
('같은 값이면 만료를 안 잡음(LRU)',LRU,'    const current = this.live(userId);\n','    const current = this.live(userId);\n    if (current && current.value.validAfterSeconds !== null && current.value.validAfterSeconds === value.validAfterSeconds) return;\n'),
('같은 값이면 만료를 안 잡음(Lua)',RD,"if cur == 'x' then\n","if cur == new and new ~= 'x' then return 0 end\nif cur == 'x' then\n"),
('덮을 때 옛 만료를 둠(Lua)',RD,"redis.call('SET', KEYS[1], new, 'PX', ARGV[2])","if cur then redis.call('SET', KEYS[1], new, 'KEEPTTL') else redis.call('SET', KEYS[1], new, 'PX', ARGV[2]) end"),
('덮을 때 옛 만료를 둠(LRU)',LRU,'    this.store(userId, value);\n  }\n\n  private live','''    this.store(userId, value);
    if (current) this.entries.set(userId, { value, expiresAt: current.expiresAt });
  }

  private live'''),
('삭제로 덮을 때만 만료 없음(Lua)',RD,"redis.call('SET', KEYS[1], new, 'PX', ARGV[2])","redis.call('SET', KEYS[1], new, 'PX', ARGV[2])\nif new == 'x' then redis.call('PERSIST', KEYS[1]) end"),
('삭제 표시의 만료를 절반만(Lua)',RD,"if cur == 'x' then\n  redis.call('PEXPIRE', KEYS[1], ARGV[2])","if cur == 'x' then\n  redis.call('PEXPIRE', KEYS[1], ARGV[2] / 2)"),
('지킨 옛 값의 만료를 절반만(Lua)',RD,"c > n then\n    redis.call('PEXPIRE', KEYS[1], ARGV[2])","c > n then\n    redis.call('PEXPIRE', KEYS[1], ARGV[2] / 2)"),
('채우기의 만료가 1분 김(Redis)',RD,"'PX', String(this.ttlMs), 'NX'","'PX', String(this.ttlMs + 60_000), 'NX'"),
('쓰기의 만료가 1분 김(Redis)',RD,'[encodeSessionCutoff(value), String(this.ttlMs)]','[encodeSessionCutoff(value), String(this.ttlMs + 60_000)]'),
('채우기가 NX를 잃음(Redis)',RD,", 'NX']","]"),
('채우기가 있던 값의 만료만 늘림(Redis)',RD,"'NX']);","'NX']);\n    await this.send('PEXPIRE', [this.key(userId), String(this.ttlMs)]);"),
('채우기가 있던 값을 덮음(LRU)',LRU,'    if (this.live(userId)) return;\n',''),
('만료 시각에 아직 살아 있음(LRU)',LRU,'entry.expiresAt <= this.now()','entry.expiresAt < this.now()'),
('메모리에 만료를 절반만 넘김',IDX,'new LruSessionCutoffCache({ ttlMs })','new LruSessionCutoffCache({ ttlMs: ttlMs / 2 })'),
('Redis에 만료를 절반만 넘김',IDX,'new RedisSessionCutoffCache(redis, ttlMs)','new RedisSessionCutoffCache(redis, ttlMs / 2)'),
('거절하며 있던 값을 지움(LRU)',LRU,'    assertWritableCutoff(value);\n','    if (value.exists && value.validAfterSeconds === null) this.entries.delete(userId);\n    assertWritableCutoff(value);\n'),
('재시도가 30초를 넘김',CU,'12_800]','12_800, 25_600]'),
('재시도 마지막 하나를 뺌',CU,'6_400, 12_800]','6_400]'),
('재시도가 DB 대신 처음 값을 안 읽고 그만둠',CU,'        await this.cache.set(userId, latest);\n',''),
('포기 횟수를 틀리게 적음',CU,'attempts: attempt }','attempts: attempt + 1 }'),
('도우미: 폐기와 시각을 함께 시작',EU,'''  await users.setSessionsValidAfter({ userId, validAfterSeconds: currentSessionCutoffSeconds(), event, requestId });
  await refreshTokens.revokeAllForUser(userId);''','''  await Promise.all([
    users.setSessionsValidAfter({ userId, validAfterSeconds: currentSessionCutoffSeconds(), event, requestId }),
    refreshTokens.revokeAllForUser(userId),
  ]);'''),
('라우터: SSE를 먼저 닫고 뒤에 또 닫음',RT,END,'    ctx.sseConnections.closeAllForUser(ctx.userId);\n'+END),
('라우터: 세션을 끝내는 것을 안 기다림(도우미)',RT,'    await endUserSessions({ users','    void endUserSessions({ users'),
('라우터: 계정 삭제가 세션 끝내기를 안 기다림',RT,ENDS,ENDS.replace('await','void')),
('라우터: 계정 삭제가 세션을 안 끝냄',RT,ENDS+'\n',''),
('라우터: 계정을 지운 뒤에 SSE를 닫음',RT,ENDS+'\n      const deleted = await users.deleteAccount({ verified, requestId: ctx.requestId });',"""      await endUserSessions({ users, refreshTokens, userId: ctx.userId, event: 'auth_account_delete_started', requestId: ctx.requestId });
      const deleted = await users.deleteAccount({ verified, requestId: ctx.requestId });
      ctx.sseConnections.closeAllForUser(ctx.userId);"""),
('라우터: 교체 때 SSE를 먼저 닫고 뒤에 또 닫음',RT,REVOKE,'        ctx.sseConnections.closeAllForUser(ctx.userId);\n'+REVOKE),
('라우터: 새 세션을 먼저 주고 폐기',RT,REVOKE+"\n        ctx.securityEvent('auth_password_changed', { userId: ctx.userId });\n"+ISSUE,ISSUE+REVOKE+"\n        ctx.securityEvent('auth_password_changed', { userId: ctx.userId });\n"),
('라우터: 교체 때 SSE를 안 닫음',RT,REVOKE,REVOKE.split('\n')[0]),
('라우터: 새 세션을 준 뒤 SSE를 닫음(규칙 위반 아님, 살아남아야 함)',RT,'        ctx.sseConnections.closeAllForUser(ctx.userId);\n        ctx.securityEvent(\'auth_password_changed\', { userId: ctx.userId });\n'+ISSUE,"        ctx.securityEvent('auth_password_changed', { userId: ctx.userId });\n"+ISSUE+'        ctx.sseConnections.closeAllForUser(ctx.userId);\n'),
]
