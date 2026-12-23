import sys, re
R = sys.argv[1] + '/apps/bff/src/'
def after(f, a, b):
    s = open(R + f).read(); assert s.count(a) == 1, (f, a, s.count(a))
    open(R + f, 'w').write(s.replace(a, a + b))
def rec(*v): return "    require('node:fs').appendFileSync(process.env.PROBE_OUT ?? '/dev/null', `" + ' '.join(v) + "\\n`);\n"
after('modules/auth/access-token.ts', '[secret, previousSecret] : [secret];\n', rec('이전키', '${previousSecret === null ? null : typeof previousSecret}'))
after('modules/auth/adapters/redis.ts', '    this.reuseGraceMs = reuseGraceMs;\n', rec('Redis유예', '${reuseGraceMs}'))
after('modules/auth/adapters/sql.ts', '    this.reuseGraceMs = reuseGraceMs;\n', rec('SQL유예', '${reuseGraceMs}'))
after('modules/auth/adapters/memory.ts', '    this.reuseGraceMs = reuseGraceMs;\n', rec('메모리유예', '${reuseGraceMs}'))
after('modules/auth/session-cutoff-cache.ts', '    this.warnThrottled = createThrottledWarn({ logger: this.logger });\n', rec('로거', '${String(this.logger.warn).replace(/\\s+/g, "")}'))
after('platform/rate-limit/failover.ts', "  constructor(private readonly deps: FailoverRateLimiterDeps) {\n", rec('나누는수', '${deps.mode}', '${deps.fallbackLimitDivisor}'))
p = R + 'modules/task/adapters/sql.ts'
s = open(p).read()
s, n = re.subn(r"(private readonly quota[^\n]*\n  \) \{\n    super\(db\);\n)", lambda m: m.group(1) + rec('상한', '${new.target.name}', '${quota}'), s)
assert n == 2, n
open(p, 'w').write(s)
