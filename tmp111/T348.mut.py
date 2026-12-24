import os
A='apps/bff/src/modules/auth/'
D=A+'session-cutoff-cache/'
TEST=os.environ.get('MUT_TEST','cd apps/bff && NO_COLOR=1 bun test --bail src/modules/auth src/app.test.ts src/app.security.test.ts src/account- src/auth- src/change-password src/multi-instance src/resource-protection src/revoke-user src/session-store src/session-end src/owner-command src/index.test.ts')
CU,LRU,RD,IDX=D+'cached-user-store.ts',D+'lru-cache.ts',D+'redis-cache.ts',A+'session-cutoff-cache.ts'
SET='''    await this.inner.setSessionsValidAfter(input);
    await this.writeThrough(input.userId, { exists: true, validAfterSeconds: input.validAfterSeconds });'''
MUTANTS=[
('순서: 모든 로그아웃이 캐시에 먼저 씀',CU,SET,'\n'.join(reversed(SET.split('\n')))),
('순서: 모든 로그아웃이 캐시 쓰기를 안 기다림',CU,'await this.writeThrough(input.userId, { exists: true, validAfterSeconds: input','void this.writeThrough(input.userId, { exists: true, validAfterSeconds: input'),
('순서: 계정 삭제가 캐시 쓰기를 안 기다림',CU,'if (deleted) await this.writeThrough','if (deleted) void this.writeThrough'),
('순서: 비밀번호 교체가 캐시 쓰기를 안 기다림',CU,'      await this.writeThrough(replaced','      void this.writeThrough(replaced'),
('만료: Lua 삭제 표시',RD,"if cur == 'x' then\n  redis.call('PEXPIRE', KEYS[1], ARGV[2])","if cur == 'x' then"),
('만료: Lua 옛 값을 지킴',RD,"if c and n and c > n then\n    redis.call('PEXPIRE', KEYS[1], ARGV[2])","if c and n and c > n then"),
('만료: Lua 새로 씀',RD,"redis.call('SET', KEYS[1], new, 'PX', ARGV[2])","redis.call('SET', KEYS[1], new)"),
('만료: LRU 옛 값을 지킴',LRU,'if (current) this.store(userId, current.value);\n',''),
('만료: LRU 만료된 것을 안 지움',LRU,'      this.entries.delete(userId);\n      return undefined;','      return undefined;'),
('고르기: 늘 메모리',IDX,'return redis ? new Redis','return redis && ttlMs < 0 ? new Redis'),
('고르기: Redis에 다른 만료',IDX,'new RedisSessionCutoffCache(redis, ttlMs)','new RedisSessionCutoffCache(redis, ttlMs * 100)'),
('고르기: 메모리에 다른 만료',IDX,'new LruSessionCutoffCache({ ttlMs })','new LruSessionCutoffCache({ ttlMs: ttlMs * 100 })'),
('재시도: 간격의 기본값',CU,'[200, 400, 800, 1_600, 3_200, 6_400, 12_800]','[60_000]'),
('재시도: 처음 간격을 되풀이',CU,'this.scheduleRetry(userId, attempt + 1);','this.scheduleRetry(userId, attempt);'),
('재시도: 덮을 값이 없는데 씀',CU,'if (latest.exists && latest.validAfterSeconds === null) return;\n',''),
('재시도: 포기 로그',CU,"      this.logger.error('session_cutoff_cache_write_gave_up', { userId, attempts: attempt });\n",''),
('재시도: 타이머가 붙잡음',CU,'timer.unref?.();\n',''),
('그 밖: Redis가 쓸 수 없는 값을 받음',RD,"assertWritableCutoff(value);\n    await WRITE","await WRITE"),
('그 밖: 접두사',RD,"KEY_PREFIX = 'svs:'","KEY_PREFIX = 'svs2:'"),
('그 밖: backend 이름',RD,"backend = 'redis' as const","backend = 'memory' as unknown as 'redis'"),
('그 밖: LRU 기본 개수',LRU,'MAX_ENTRIES = 50_000','MAX_ENTRIES = 5'),
('그 밖: 로그인 확인을 안 넘김',CU,'return this.inner.verifyCredentials(input);','return Promise.resolve(null);'),
# 끝내는 순서(라우터와 도우미)
('끝내기: 토큰부터 폐기',A+'end-user-sessions.ts','''  await users.setSessionsValidAfter({ userId, validAfterSeconds: currentSessionCutoffSeconds(), event, requestId });
  await refreshTokens.revokeAllForUser(userId);''','''  await refreshTokens.revokeAllForUser(userId);
  await users.setSessionsValidAfter({ userId, validAfterSeconds: currentSessionCutoffSeconds(), event, requestId });'''),
('끝내기: 토큰 폐기를 안 기다림',A+'end-user-sessions.ts','  await refreshTokens.revokeAll','  void refreshTokens.revokeAll'),
('끝내기: 시각 쓰기를 안 기다림',A+'end-user-sessions.ts','  await users.setSessions','  void users.setSessions'),
('라우터: 끝나기 전에 SSE를 닫음',A+'router.ts','''    await endUserSessions({ users, refreshTokens, userId: ctx.userId, event, requestId: ctx.requestId });
    ctx.sseConnections.closeAllForUser(ctx.userId);''','''    ctx.sseConnections.closeAllForUser(ctx.userId);
    await endUserSessions({ users, refreshTokens, userId: ctx.userId, event, requestId: ctx.requestId });'''),
('라우터: 모든 로그아웃이 SSE를 안 닫음',A+'router.ts','''requestId: ctx.requestId });
    ctx.sseConnections.closeAllForUser(ctx.userId);''','requestId: ctx.requestId });'),
('라우터: 계정을 먼저 지움',A+'router.ts','''      await endAllSessions(ctx, 'auth_account_delete_started');
      const deleted = await users.deleteAccount({ verified, requestId: ctx.requestId });''','''      const deleted = await users.deleteAccount({ verified, requestId: ctx.requestId });
      await endAllSessions(ctx, 'auth_account_delete_started');'''),
('라우터: 교체 뒤 폐기를 안 기다림',A+'router.ts','        await refreshTokens.revokeAllForUser(ctx.userId);','        void refreshTokens.revokeAllForUser(ctx.userId);'),
('라우터: 교체 뒤 SSE부터 닫음',A+'router.ts','''        await refreshTokens.revokeAllForUser(ctx.userId);
        ctx.sseConnections.closeAllForUser(ctx.userId);''','''        ctx.sseConnections.closeAllForUser(ctx.userId);
        await refreshTokens.revokeAllForUser(ctx.userId);'''),
('라우터: 로그아웃 폐기를 안 기다림',A+'router.ts','await retryIdempotent(() => refreshTokens.revoke(presented), retryWindow);','void retryIdempotent(() => refreshTokens.revoke(presented), retryWindow).catch(() => {});'),
('라우터: 폐기 전에 쿠키를 지움',A+'router.ts','''      if (presented) {
        await retryIdempotent''','''      ctx.clearAuthCookies();
      if (presented) {
        await retryIdempotent'''),
('발급: 확인하고 나서 발급',A+'issue-verified-session.ts','''  const session = await refreshTokens.issue(verified.userId);
  if (await users.isPasswordCurrent(verified)) return session;
  await refreshTokens.revoke(session.token);
  return null;''','''  if (!(await users.isPasswordCurrent(verified))) return null;
  return refreshTokens.issue(verified.userId);'''),
('발급: 되돌리지 않음',A+'issue-verified-session.ts','  await refreshTokens.revoke(session.token);\n',''),
('갱신: 돌린 뒤 시각을 읽음',A+'renew-session.ts','''  const cutoff = userId === null ? null : await users.getSessionCutoff(userId);

  const rotated = await refreshTokens.rotate(presented, { refreshKey, onReuseDetected });''','''  const rotated = await refreshTokens.rotate(presented, { refreshKey, onReuseDetected });
  const cutoff = userId === null ? null : await users.getSessionCutoff(userId);
'''),
('갱신: 거절한 세션을 안 끝냄',A+'renew-session.ts','  await refreshTokens.revoke(rotated.token);\n',''),
('순서: 저장소와 캐시를 함께 씀',CU,SET,'''    await Promise.all([
      this.inner.setSessionsValidAfter(input),
      this.writeThrough(input.userId, { exists: true, validAfterSeconds: input.validAfterSeconds }),
    ]);'''),
('만료: LRU 읽으면 늘어남',LRU,'    this.entries.set(userId, entry);\n    return entry.value;','    this.store(userId, entry.value);\n    return entry.value;'),
('만료: Redis 읽으면 늘어남',RD,"this.send('GET', [this.key(userId)])","this.send('GETEX', [this.key(userId), 'PX', String(this.ttlMs)])"),
('만료: LRU 채우면 늘어남',LRU,'if (this.live(userId)) return;\n    this.store(userId, value);','this.store(userId, this.live(userId)?.value ?? value);'),
('만료: Redis 채우기가 만료를 안 검',RD,"'PX', String(this.ttlMs), 'NX'","'NX'"),
]
