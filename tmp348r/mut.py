import shlex,subprocess,sys
A='apps/bff/src/modules/auth/'
D=A+'session-cutoff-cache/'
CU,LRU,RD,IDX,RT,EU=D+'cached-user-store.ts',D+'lru-cache.ts',D+'redis-cache.ts',A+'session-cutoff-cache.ts',A+'router.ts',A+'end-user-sessions.ts'
SETLUA="redis.call('SET', KEYS[1], new, 'PX', ARGV[2])"
FILL="'PX', String(this.ttlMs), 'NX'"
STORE="{ value, expiresAt: this.now() + this.ttlMs }"
END='''    await endUserSessions({ users, refreshTokens, userId: ctx.userId, event, requestId: ctx.requestId });
    ctx.sseConnections.closeAllForUser(ctx.userId);'''
CLOSE='        ctx.sseConnections.closeAllForUser(ctx.userId);\n'
REPL='        const replaced = await users.replacePassword({ verified, newPassword: input.newPassword, requestId: ctx.requestId });\n'
REVOKE='        await refreshTokens.revokeAllForUser(ctx.userId);\n'
EVT="        ctx.securityEvent('auth_password_changed', { userId: ctx.userId });\n"
ISSUE='        const session = await issueVerifiedSession({ users, refreshTokens, verified: replaced.verified });\n'
NOSESS='''        if (!session) {
          ctx.clearAuthCookies();
          throw new DomainError(DOMAIN_ERROR_CODES.UNAUTHENTICATED);
        }
'''
M=[
('Lua: cutoff 없음을 덮을 때 옛 만료를 둠',RD,SETLUA,"if cur == 'n' then redis.call('SET', KEYS[1], new, 'KEEPTTL') else "+SETLUA+" end"),
('Lua: cutoff 없음을 덮을 때만 만료 없음',RD,SETLUA,"if cur == 'n' then redis.call('SET', KEYS[1], new) else "+SETLUA+" end"),
('LRU: cutoff 없음을 덮을 때 옛 만료를 둠',LRU,'    this.store(userId, value);\n  }\n\n  private live','''    this.store(userId, value);
    if (current && current.value.exists && current.value.validAfterSeconds === null) this.entries.set(userId, { value, expiresAt: current.expiresAt });
  }

  private live'''),
('Redis 채우기: 초 단위(EX)',RD,FILL,"'EX', String(this.ttlMs), 'NX'"),
('Redis 채우기: ms를 초로 나눔',RD,FILL,"'PX', String(this.ttlMs / 1000), 'NX'"),
('Redis 채우기: cutoff 없음에만 만료 없음',RD,"'SET', [this.key(userId), encodeSessionCutoff(value), "+FILL+"]","'SET', value.exists && value.validAfterSeconds === null ? [this.key(userId), 'n', 'NX'] : [this.key(userId), encodeSessionCutoff(value), "+FILL+"]"),
('Lua: SET이 초 단위(EX)',RD,SETLUA,SETLUA.replace("'PX'","'EX'")),
('Lua: 삭제 표시의 만료가 초 단위(EXPIRE)',RD,"if cur == 'x' then\n  redis.call('PEXPIRE'","if cur == 'x' then\n  redis.call('EXPIRE'"),
('Lua: 지킨 값의 만료가 초 단위(EXPIRE)',RD,"c > n then\n    redis.call('PEXPIRE'","c > n then\n    redis.call('EXPIRE'"),
('Lua: 넘기는 만료를 1000으로 나눔',RD,'[encodeSessionCutoff(value), String(this.ttlMs)]','[encodeSessionCutoff(value), String(this.ttlMs / 1000)]'),
('Lua: PEXPIRE NX(만료가 없을 때만)',RD,"redis.call('PEXPIRE', KEYS[1], ARGV[2])","redis.call('PEXPIRE', KEYS[1], ARGV[2], 'NX')"),
('Redis set이 응답을 안 기다림',RD,'await WRITE_SCRIPT.run(','void WRITE_SCRIPT.run('),
('LRU: 만료 *1000',LRU,STORE,STORE.replace('this.ttlMs','this.ttlMs * 1000')),
('LRU: 만료 /1000',LRU,STORE,STORE.replace('this.ttlMs','this.ttlMs / 1000')),
('LRU: 삭제 표시는 만료 없음',LRU,STORE,"{ value, expiresAt: value.exists ? this.now() + this.ttlMs : Number.POSITIVE_INFINITY }"),
('LRU: 만료된 값도 있는 것으로 보고 안 채움',LRU,'if (this.live(userId)) return;','if (this.entries.has(userId)) return;'),
('LRU: 만료된 더 늦은 값이 set을 막음',LRU,'const current = this.live(userId);','const current = this.entries.get(userId);'),
('저장소: 계정 삭제가 캐시에 먼저 씀',CU,'''    const deleted = await this.inner.deleteAccount(input);
    if (deleted) await this.writeThrough(input.verified.userId, { exists: false, validAfterSeconds: null });''','''    await this.writeThrough(input.verified.userId, { exists: false, validAfterSeconds: null });
    const deleted = await this.inner.deleteAccount(input);'''),
('저장소: 계정 삭제가 맞는 비밀번호면 캐시에 먼저 씀',CU,'''    const deleted = await this.inner.deleteAccount(input);
    if (deleted) await this.writeThrough(input.verified.userId, { exists: false, validAfterSeconds: null });''','''    if (await this.inner.isPasswordCurrent(input.verified)) await this.writeThrough(input.verified.userId, { exists: false, validAfterSeconds: null });
    const deleted = await this.inner.deleteAccount(input);'''),
('저장소: 재시도가 처음 값을 씀',CU,'this.scheduleRetry(userId, 0);','setTimeout(() => void this.cache.set(userId, cutoff).catch(() => this.scheduleRetry(userId, 1)), this.retryDelays[0] ?? 0);'),
('저장소: 성공한 뒤에도 다시 씀',CU,'        await this.cache.set(userId, latest);\n','        await this.cache.set(userId, latest);\n        this.scheduleRetry(userId, attempt + 1);\n'),
('저장소: 캐시 쓰기 실패가 요청을 실패시킴',CU,'      this.scheduleRetry(userId, 0);\n','      this.scheduleRetry(userId, 0);\n      throw error;\n'),
('도우미: 시각을 못 써도 폐기',EU,'  await users.setSessionsValidAfter({ userId, validAfterSeconds: currentSessionCutoffSeconds(), event, requestId });\n  await refreshTokens.revokeAllForUser(userId);','  try {\n    await users.setSessionsValidAfter({ userId, validAfterSeconds: currentSessionCutoffSeconds(), event, requestId });\n  } finally {\n    await refreshTokens.revokeAllForUser(userId);\n  }'),
('도우미: 시각이 밀리초',EU,'validAfterSeconds: currentSessionCutoffSeconds()','validAfterSeconds: currentSessionCutoffSeconds() * 1000'),
('도우미: 폐기 실패를 삼킴',EU,'await refreshTokens.revokeAllForUser(userId);','await refreshTokens.revokeAllForUser(userId).catch(() => {});'),
('라우터: 끝내기에 실패해도 SSE를 닫음',RT,END,'''    try {
      await endUserSessions({ users, refreshTokens, userId: ctx.userId, event, requestId: ctx.requestId });
    } finally {
      ctx.sseConnections.closeAllForUser(ctx.userId);
    }'''),
('라우터: 교체와 폐기를 함께 시작',RT,REPL+'''        if (!replaced) throw new DomainError(DOMAIN_ERROR_CODES.INVALID_PASSWORD);
'''+REVOKE,'''        const [replaced] = await Promise.all([
          users.replacePassword({ verified, newPassword: input.newPassword, requestId: ctx.requestId }),
          refreshTokens.revokeAllForUser(ctx.userId),
        ]);
        if (!replaced) throw new DomainError(DOMAIN_ERROR_CODES.INVALID_PASSWORD);
'''),
('라우터: 폐기와 새 세션을 함께 시작',RT,REVOKE+CLOSE+EVT+ISSUE,'''        const [session] = await Promise.all([
          issueVerifiedSession({ users, refreshTokens, verified: replaced.verified }),
          refreshTokens.revokeAllForUser(ctx.userId),
        ]);
'''+CLOSE+EVT),
('라우터: 새 세션을 만든 뒤 SSE를 닫음',RT,CLOSE+EVT+ISSUE,EVT+ISSUE+CLOSE),
('라우터: 새 세션을 확인한 뒤 SSE를 닫음',RT,CLOSE+EVT+ISSUE+NOSESS,EVT+ISSUE+NOSESS+CLOSE),
('라우터: 교체 때 폐기를 빠뜨림',RT,REVOKE,''),
('라우터: 계정 삭제가 시각만 쓰고 폐기를 빠뜨림',RT,"await endAllSessions(ctx, 'auth_account_delete_started');","await users.setSessionsValidAfter({ userId: ctx.userId, validAfterSeconds: Math.floor(Date.now() / 1000), event: 'auth_account_delete_started', requestId: ctx.requestId });\n      ctx.sseConnections.closeAllForUser(ctx.userId);"),
('라우터: 모든 로그아웃이 끝내기를 안 기다림',RT,"await endAllSessions(ctx, 'auth_logout_all');","void endAllSessions(ctx, 'auth_logout_all');"),
('라우터: SSE 닫기를 다음 마이크로태스크에 예약하고 끝냄',RT,END,'''    void Promise.resolve().then(() => ctx.sseConnections.closeAllForUser(ctx.userId));
    await endUserSessions({ users, refreshTokens, userId: ctx.userId, event, requestId: ctx.requestId });'''),
('조립: 서버가 액세스 토큰의 만료를 넘김','apps/bff/src/index.ts','ttlMs: config.sessionCutoffCacheTtlMs','ttlMs: config.accessTtlMs'),
('조립: 운영자 도구가 액세스 토큰의 만료를 넘김','apps/bff/src/revoke-user-sessions.ts','ttlMs: config.sessionCutoffCacheTtlMs','ttlMs: config.accessTtlMs'),
]
if __name__=='__main__':
    k,n=map(int,sys.argv[1].split('/'));test=sys.argv[2];only=sys.argv[3].split('|') if len(sys.argv)>3 else None
    for i,(name,file,old,new) in enumerate(M):
        if only and not any(o in name for o in only): continue
        if not only and i%n!=k: continue
        src=open(file).read()
        if old not in src: print('## 못 찾음:',name,flush=True); continue
        open(file,'w').write(src.replace(old,new))
        try: r=subprocess.run('timeout -k 5 300 bash -c '+shlex.quote(test),shell=True,capture_output=True,text=True,errors='replace')
        finally: open(file,'w').write(src)
        out=r.stdout+r.stderr
        bad=sorted({l.strip()[:150] for l in out.splitlines() if '(fail)' in l})
        v='끝나지 않음' if r.returncode in (124,137) else '잡음' if r.returncode else '살아남음'
        print(f"## {v}: {name} | {' // '.join(bad[:2]) or (out[-200:] if r.returncode else '')}",flush=True)
