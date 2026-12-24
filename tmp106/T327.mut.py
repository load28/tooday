R='apps/bff/src/'
W='apps/web/src/app/trpc.ts'
T='if (now - current.supersededAt < this.reuseGraceMs) throw new DomainError(DOMAIN_ERROR_CODES.REFRESH_SUPERSEDED);'
MUTANTS=[
('메모리만 옛 답',R+'modules/auth/adapters/memory.ts',T,'if (now - current.supersededAt < this.reuseGraceMs) return null;'),
('SQL만 옛 답',R+'modules/auth/adapters/sql.ts','throw new DomainError(DOMAIN_ERROR_CODES.REFRESH_SUPERSEDED);','return null;'),
('Redis만 옛 답',R+'modules/auth/adapters/redis.ts',"if (status === 'grace') throw new DomainError(DOMAIN_ERROR_CODES.REFRESH_SUPERSEDED);","if (status === 'grace') return null;"),
('재사용도 409(Redis)',R+'modules/auth/adapters/redis.ts',"if (status === 'grace')","if (status === 'grace' || status === 'reuse')"),
('폐기된 세션도 409(Redis)',R+'modules/auth/adapters/redis.ts',"if (status === 'missing' || status === 'revoked' ||","if (status === 'revoked') throw new DomainError(DOMAIN_ERROR_CODES.REFRESH_SUPERSEDED);\n    if (status === 'missing' ||"),
('도메인 오류도 다시 물음',R+'platform/retry-idempotent.ts',"      if (error instanceof DomainError) throw error;\n",""),
('401로 답함',R+'trpc/init.ts',"[DOMAIN_ERROR_CODES.REFRESH_SUPERSEDED]: 'CONFLICT'","[DOMAIN_ERROR_CODES.REFRESH_SUPERSEDED]: 'UNAUTHORIZED'"),
('409에도 쿠키를 지움',R+'modules/auth/router.ts',"const onReuseDetected = ({ userId }","ctx.clearAuthCookies();\n      const onReuseDetected = ({ userId }"),
('웹이 409를 세션 상실로',W,"  if (res.status === 409) throw new RefreshSupersededError();\n",""),
('웹이 409를 성공으로',W,"if (res.status === 409) throw new RefreshSupersededError();","if (res.status === 409) return true;"),
('웹이 다시 보내지 않음',W,"if (res.status === 409) throw new RefreshSupersededError();","if (res.status === 409) throw new RefreshUnavailableError();"),
('웹이 끝없이 다시 보냄',W," || superseded === SUPERSEDED_RETRIES",""),
('웹이 쉬지 않고 다시 보냄',W,"fullJitterDelayMs(superseded, SUPERSEDED_BACKOFF)","0"),
('웹이 5xx도 다시 보냄',W,"!(error instanceof RefreshSupersededError)","!(error instanceof RefreshUnavailableError)"),
('다른 탭의 갱신을 다시 보지 않음',W,"retryWhileSuperseded(() => renewOnce({ requestedAt, taken }))","retryWhileSuperseded(((checked) => () => renewOnce({ requestedAt: checked++ ? Number.POSITIVE_INFINITY : requestedAt, taken }))(0))"),
('401에도 다른 탭을 봄(옛 규칙)',W,"  return res.ok;\n","  return res.ok || cookiesRenewedAt() >= requestedAt;\n"),
]
TEST='(cd apps/bff && bun test src/modules/auth src/platform/retry-idempotent.test.ts src/app.test.ts src/session-store-outage.test.ts 2>&1); a=$?; (cd apps/web && bunx --no-install vitest run src/app/trpc.test.ts src/app/session-cookies.test.ts 2>&1); b=$?; exit $((a+b))'
