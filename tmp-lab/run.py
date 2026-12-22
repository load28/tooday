import subprocess, sys, re
T='apps/web/src/app/trpc.ts'; I='apps/web/src/app/idempotent-retry.ts'
RETRY='  return fetchBff(input, init);\n}\n\nexport interface'
SIG='init.signal ? AbortSignal.any([init.signal, deadline]) : deadline'
M=[
 ('base',T,'',''),
 ('첫 요청에 상한 없음',T,'const res = await fetchBff(input, init);',"const res = await fetch(input, { ...init, credentials: 'include' });"),
 ('갱신에 상한 없음',T,'res = await fetchBff(refreshUrl(), {',"res = await fetch(refreshUrl(), { credentials: 'include',"),
 ('다시 보내는 요청에 상한 없음',T,RETRY,RETRY.replace('fetchBff(input, init)',"fetch(input, { ...init, credentials: 'include' })")),
 ('취소 신호가 있으면 상한 없음',T,SIG,'init.signal ?? deadline'),
 ('부른 쪽의 취소를 버리기',T,SIG,'deadline'),
 ('쿠키를 싣지 않기',T,"credentials: 'include', signal",'signal'),
 ('상한이 머리글까지만',T,"  const deadline = AbortSignal.timeout(BFF_REQUEST_TIMEOUT_MS);\n","  const timer = AbortSignal.timeout(BFF_REQUEST_TIMEOUT_MS);\n  const controller = new AbortController();\n  const deadline = controller.signal;\n  const expire = () => controller.abort(timer.reason);\n  timer.addEventListener('abort', expire);\n"),
 ('다른 상한 값을 넘기기',T,'AbortSignal.timeout(BFF_REQUEST_TIMEOUT_MS)','AbortSignal.timeout(BFF_REQUEST_TIMEOUT_MS * 2)'),
 ('401의 본문을 미리 읽지 않기',T,'new Response(await res.text(), res)','res'),
 ('읽어 둔 401의 상태를 잃기',T,'new Response(await res.text(), res)','new Response(await res.text())'),
 ('갱신 실패 때 다 읽은 응답을 돌려주기',T,'RefreshUnavailableError) return unauthorized;','RefreshUnavailableError) return res;'),
 ('세션 상실 때 다 읽은 응답을 돌려주기',T,'onSessionLost();\n    return unauthorized;','onSessionLost();\n    return res;'),
 ('갱신이 상한을 넘기면 세션 상실로',T,'throw new RefreshUnavailableError({ cause: error });','return false;'),
 ('세션 상실을 알리지 않기',T,'    onSessionLost();\n',''),
 ('상한을 넘긴 멱등 쓰기를 다시 보내지 않기',I,'  const status = error.data?.httpStatus;',"  if (error.meta?.causes === 'TimeoutError') return false;\n  const status = error.data?.httpStatus;"),
 ('SSR에서만 상한 없음',T,"  return fetch(input, { ...init, credentials: 'include', signal });","  if (typeof window === 'undefined') return fetch(input, { ...init, credentials: 'include' });\n  return fetch(input, { ...init, credentials: 'include', signal });"),
 ('브라우저에서만 상한 없음',T,"  return fetch(input, { ...init, credentials: 'include', signal });","  if (typeof window !== 'undefined') return fetch(input, { ...init, credentials: 'include' });\n  return fetch(input, { ...init, credentials: 'include', signal });"),
 ('읽어 둔 401의 머리글을 잃기',T,'new Response(await res.text(), res)','new Response(await res.text(), { status: res.status })'),
 ('갱신이 429일 때 다 읽은 응답을 돌려주기',T,'    if (error instanceof RefreshThrottledError || error','    if (error instanceof RefreshThrottledError) return res;\n    if (error'),
 ('갱신의 429를 그대로 던지기',T,'if (error instanceof RefreshThrottledError || error instanceof RefreshUnavailableError) return','if (error instanceof RefreshUnavailableError) return'),
 ('다시 보내는 요청에서 취소를 버리기',T,RETRY,RETRY.replace('fetchBff(input, init)','fetchBff(input, { ...init, signal: null })')),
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
