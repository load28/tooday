import subprocess
B='apps/bff/src/'
def sh(c):
    p=subprocess.run(['bash','-c',c],cwd='apps/bff',capture_output=True,text=True); return p.returncode,p.stdout+p.stderr
I=B+'trpc/init.ts';C=B+'trpc/context.ts';U=B+'platform/user-turns.ts';S=B+'platform/bounded-semaphore.ts'
T='bun test src/user-read-turns.test.ts src/platform/user-turns.test.ts src/platform/db/user-write-turns.test.ts src/platform/bounded-semaphore.test.ts src/platform/config.test.ts'
G="return type === 'query' ? readTurns.run(userId, proceed) : proceed();"
M=[
('하나만 남아도 줄을 버림(activeCount < concurrency)',[(U,'turn.activeCount === 0','turn.activeCount < concurrency')]),
('요청 한도보다 먼저 줄을 섬',[(I,'export const protectedProcedure = publicProcedure.use(','export const protectedProcedure = t.procedure.use(domainErrorMapper).use('),(I,G,G+'\n}).use(async ({ ctx, path, next }) => {\n  await ctx.rateLimit("trpcUser", ctx.userId, path);\n  return next();')]),
('차례를 얻자마자 놓음',[(I,G,"return type === 'query' ? readTurns.run(userId, async () => {}).then(proceed) : proceed();")]),
('배치 하나에 차례 하나',[(I,"export const protectedProcedure","const riders = new WeakMap<object, Promise<void>>();\nexport const protectedProcedure"),(I,'({ ctx, type, next })','async ({ ctx, type, next })'),(I,G,"""if (type !== 'query') return proceed();
  const first = riders.get(ctx.setAuthCookies);
  if (first) {
    await first;
    return proceed();
  }
  const got = Promise.withResolvers<void>();
  riders.set(ctx.setAuthCookies, got.promise);
  return readTurns.run(userId, () => {
    got.resolve();
    return proceed();
  });""")]),
('요청마다 새 줄',[(C,'      readTurns,\n      clientIp','      readTurns: createUserTurns({ concurrency: config.readsPerUser, maxWaitMs: config.pgTimeouts.statementTimeoutMs }),\n      clientIp'),(C,"import type { UserTurns } from","import { createUserTurns, type UserTurns } from")]),
('실패하면 두 번 풂',[(S,'return await task();\n    } finally','return await task();\n    } catch (error) {\n      this.release();\n      throw error;\n    } finally')]),
('시간 초과가 자리를 품',[(S,"reject(new SemaphoreRejectedError('wait_timeout'));","this.active -= 1;\n        reject(new SemaphoreRejectedError('wait_timeout'));")]),
('시간 초과가 줄에 남음',[(S,'if (index >= 0) this.waiters.splice(index, 1);','')]),
]
for name,ed in M:
    old={}
    for p,a,b in ed:
        s=open(p).read(); old.setdefault(p,s); assert a in s,(name,a); open(p,'w').write(s.replace(a,b,1))
    code,out=sh(T); f=[l[:150] for l in out.splitlines() if l.startswith('(fail)')]
    line=('CAUGHT ' if code else 'SURVIVED ')+name+' | '+' ## '.join(f[:4])
    if not code:
        tc,to=sh('bun run typecheck'); code,out=sh('bun test src'); f=[l[:150] for l in out.splitlines() if l.startswith('(fail)')]
        line+=f' | typecheck={tc} full={code} '+' ## '.join(f[:4])
    print(line,flush=True)
    for p,s in old.items(): open(p,'w').write(s)
