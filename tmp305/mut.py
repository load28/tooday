import subprocess
B='apps/bff/src/'
def sh(c):
    p=subprocess.run(['bash','-c',c],cwd='apps/bff',capture_output=True,text=True); return p.returncode,p.stdout+p.stderr
I=B+'trpc/init.ts';C=B+'trpc/context.ts';U=B+'platform/user-turns.ts';S=B+'platform/bounded-semaphore.ts'
T='bun test src/user-read-turns.test.ts src/platform/user-turns.test.ts src/platform/db/user-write-turns.test.ts src/platform/bounded-semaphore.test.ts src/platform/config.test.ts src/platform/env.test.ts'
G="return type === 'query' ? readTurns.run(userId, proceed) : proceed();"
M=[
('하나만 남아도 줄을 버림',[(U,'turn.activeCount === 0','turn.activeCount < concurrency')]),
('로그인한 사용자의 한도보다 먼저 줄을 섬',[(I,'export const protectedProcedure = publicProcedure.use(',"""export const protectedProcedure = t.procedure.use(domainErrorMapper).use(async ({ ctx, path, next }) => {
  if (!ctx.userId) await ctx.rateLimit('trpcAnon', rateLimitIpSubject(ctx.clientIp), path);
  return next();
}).use("""),(I,G,G+"""
}).use(async ({ ctx, path, next }) => {
  await ctx.rateLimit('trpcUser', ctx.userId, path);
  return next();""")]),
('0을 받아들임',[(B+'platform/config/limits.ts','fallback: DEFAULT_READS_PER_USER, min: 1','fallback: DEFAULT_READS_PER_USER, min: 0')]),
('환경 변수를 안 읽음',[(B+'platform/config/limits.ts',"readInteger(env, 'BFF_READS_PER_USER', { fallback: DEFAULT_READS_PER_USER, min: 1 })",'DEFAULT_READS_PER_USER')]),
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

for k in range(10):
    code,out=sh(T); print('REPEAT',k,code,[l.strip() for l in out.splitlines() if l.strip().endswith((' pass',' fail'))],flush=True)
