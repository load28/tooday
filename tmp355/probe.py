import re
def ins(f,a,b):
    p='apps/bff/src/'+f; s=open(p).read(); assert s.count(a)==1,(f,a,s.count(a)); open(p,'w').write(s.replace(a,b))
P="console.error('@@P ' + JSON.stringify({}));"
def p(x): return "console.error('@@P ' + JSON.stringify("+x+"));"
ins('modules/auth/adapters/sql.ts',"    this.idleTtlMs = idleTtlMs;",p("['sql-refresh', idleTtlMs, absoluteTtlMs, reuseGraceMs]")+"\n    this.idleTtlMs = idleTtlMs;")
ins('modules/auth/adapters/redis.ts',"    this.idleTtlMs = idleTtlMs;",p("['redis-refresh', idleTtlMs, absoluteTtlMs, reuseGraceMs]")+"\n    this.idleTtlMs = idleTtlMs;")
ins('modules/auth/session-cutoff-cache/lru-cache.ts',"    this.now = now;",p("['lru', ttlMs]")+"\n    this.now = now;")
ins('modules/auth/session-cutoff-cache/redis-cache.ts',"    this.timeoutMs = timeoutMs;\n  }",p("['redis-cutoff', this.ttlMs]")+"\n    this.timeoutMs = timeoutMs;\n  }")
ins('platform/bounded-semaphore.ts',"constructor(private readonly options: BoundedSemaphoreOptions) {}","constructor(private readonly options: BoundedSemaphoreOptions) { "+p("['semaphore', options.concurrency, String(options.queueLimit), options.maxWaitMs]")+" }")
ins('platform/rate-limit/failover.ts',"constructor(private readonly deps: FailoverRateLimiterDeps) {","constructor(private readonly deps: FailoverRateLimiterDeps) { "+p("['failover', deps.mode, deps.fallbackLimitDivisor]"))
ins('platform/connection-limiter.ts',"constructor(private readonly maxPerKey: number) {}","constructor(private readonly maxPerKey: number) { "+p("['limiter', maxPerKey]")+" }")
ins('platform/connection-limiter.ts',"    let closed = 0;\n    for (let stepsLeft",p("['closeAll', spreadMs]")+"\n    let closed = 0;\n    for (let stepsLeft")
ins('platform/redis/client.ts',"  const client = new RedisClient(url, { maxRetries","  "+p("['redis-open', name, url === process.env.REDIS_URL]")+"\n  const client = new RedisClient(url, { maxRetries")
f='apps/bff/src/platform/redis/credentials.ts'; s=open(f).read(); s,n=re.subn(r"const client = new RedisClient\((\w+)\);",lambda m:p(f"['redis-check', {m[1]} === process.env.REDIS_URL]")+m[0],s); assert n==1; open(f,'w').write(s)
ins('platform/redis-sync-broker.ts',"  const publisher =",p("['redis-subscribe', redisUrl === process.env.REDIS_URL]")+"\n  const publisher =")
ins('platform/security-events.ts',".digest('hex');\n",".digest('hex');\n") 
