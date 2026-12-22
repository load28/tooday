import subprocess, sys, re
T='apps/web/src/app/trpc.ts'; I='apps/web/src/app/idempotent-retry.ts'
RETRY='  return fetchBff(input, init);\n}\n\nexport interface'
SIG='init.signal ? AbortSignal.any([init.signal, deadline]) : deadline'
M=[
 ('base',T,'',''),
 ('갱신이 429일 때 다 읽은 응답을 돌려주기',T,'error instanceof RefreshUnavailableError) return unauthorized;','error instanceof RefreshUnavailableError) return error instanceof RefreshThrottledError ? res : unauthorized;'),
]
shard,of=int(sys.argv[1]),int(sys.argv[2])
for i,(n,f,a,b) in enumerate(M):
    if n!='base' and i%of!=shard: continue
    s=open(f).read()
    if n!='base':
        if s.count(a)!=1: print('MISS',n,s.count(a),flush=True); continue
        m=s.replace(a,b)
        if '머리글까지만' in n: m=m.replace("return fetch(input, { ...init, credentials: 'include', signal });","return fetch(input, { ...init, credentials: 'include', signal }).finally(() => timer.removeEventListener('abort', expire));",1)
        open(f,'w').write(m)
    r=subprocess.run('cd apps/web && bunx vitest run src/app/trpc.test.ts src/app/response-free-errors.test.ts src/app/idempotent-retry.test.ts',shell=True,capture_output=True,text=True)
    t=subprocess.run('cd apps/web && bunx tsc --noEmit' if n=='base' else 'true',shell=True,capture_output=True,text=True)
    open(f,'w').write(s)
    o=re.sub(r'\x1b\[[0-9;]*m','',r.stdout+r.stderr)
    fails=list(dict.fromkeys(re.findall(r'FAIL\s+(.{0,160})',o)))
    print(f'[{n}] test {r.returncode} tsc {t.returncode} {re.findall(r"Tests .*",o)}',flush=True)
    for x in fails: print('    ',x,flush=True)
    if n=='base' and r.returncode: print(o[-6000:])
    if n=='base' and t.returncode: print(t.stdout[-3000:])
