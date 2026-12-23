import sys, re
R = sys.argv[1] + '/apps/bff/src/'
def after(f, a, b, n=1):
    s = open(R + f).read(); assert s.count(a) >= n, (f, a)
    open(R + f, 'w').write(s.replace(a, a + b, n))
after('modules/auth/access-token.ts', '[secret, previousSecret] : [secret];\n', "  console.log('PROBE 검증 키 수', verificationKeys.length);\n")
after('modules/auth/adapters/redis.ts', '    this.reuseGraceMs = reuseGraceMs;\n', "    console.log('PROBE Redis 유예', reuseGraceMs);\n")
after('modules/auth/adapters/sql.ts', '    this.reuseGraceMs = reuseGraceMs;\n', "    console.log('PROBE SQL 유예', reuseGraceMs);\n")
after('modules/auth/session-cutoff-cache.ts', '    this.warnThrottled = createThrottledWarn({ logger: this.logger });\n', "    this.logger.warn('PROBE 컷오프 캐시 로거');\n")
after('platform/rate-limit/failover.ts', "  constructor(private readonly deps: FailoverRateLimiterDeps) {\n", "    console.log('PROBE 나누는 수', deps.mode, deps.fallbackLimitDivisor);\n")
p = R + 'modules/task/adapters/sql.ts'
s = open(p).read()
s, n = re.subn(r"(private readonly quota[^\n]*\n  \) \{\n    super\(db\);\n)", r"\1    console.log('PROBE 상한', new.target.name, quota);\n", s)
assert n == 2, n
open(p, 'w').write(s)
