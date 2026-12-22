import subprocess, re, sys
T='apps/web/src/app/trpc.ts'
SIG='const signal = init.signal ? AbortSignal.any([init.signal, deadline]) : deadline;'
RETRY='  return fetchBff(input, init);\n}\n\nexport interface'
BOTH="if (error instanceof RefreshThrottledError || error instanceof RefreshUnavailableError) return unauthorized;"
M=[
 ('base',[]),
 ('SSR no deadline',[(SIG,"const signal = typeof window === 'undefined' ? init.signal : init.signal ? AbortSignal.any([init.signal, deadline]) : deadline;")]),
 ('browser no deadline',[(SIG,"const signal = typeof window !== 'undefined' ? init.signal : init.signal ? AbortSignal.any([init.signal, deadline]) : deadline;")]),
 ('401 loses headers',[('new Response(await res.text(), res)','new Response(await res.text(), { status: res.status })')]),
 ('401 loses body',[('new Response(await res.text(), res)','new Response(null, res)')]),
 ('429 refresh returns consumed res',[(BOTH,"if (error instanceof RefreshThrottledError) return res;\n    if (error instanceof RefreshUnavailableError) return unauthorized;")]),
 ('429 refresh rethrows',[(BOTH,"if (error instanceof RefreshUnavailableError) return unauthorized;")]),
 ('5xx refresh treated as lost',[('if (res.status >= 500) throw new RefreshUnavailableError();','')]),
 ('resend drops caller cancel',[(RETRY,RETRY.replace('fetchBff(input, init)','fetchBff(input, { ...init, signal: undefined })'))]),
 ('resend without credentials+deadline order',[("{ ...init, credentials: 'include', signal }","{ credentials: 'include', signal, ...init }")]),
 ('clone instead of read',[('new Response(await res.text(), res)','res.clone()')]),
 ('one more deadline around all',[('const res = await fetchBff(input, init);',"const whole = AbortSignal.timeout(BFF_REQUEST_TIMEOUT_MS);\n  init = { ...init, signal: init?.signal ? AbortSignal.any([init.signal, whole]) : whole };\n  const res = await fetchBff(input, init);")]),
 ('read every body before 401 check',[('const res = await fetchBff(input, init);','const first = await fetchBff(input, init);\n  const res = new Response(await first.text(), first);')]),
 ('mutations without deadline',[(SIG,"const signal = init.method === 'POST' ? init.signal : init.signal ? AbortSignal.any([init.signal, deadline]) : deadline;")]),
 ('limit value x10',[('= 30_000','= 300_000')]),
]
M=[m for m in M if m[0] in ('base','SSR no deadline','401 loses headers','429 refresh returns consumed res','429 refresh rethrows','resend drops caller cancel')]
shard=int(sys.argv[1])
for i,(n,edits) in enumerate(M):
    if i%6!=shard: continue
    s=open(T).read(); m=s
    miss=[a for a,_ in edits if m.count(a)!=1]
    if miss: print('MISS',n,miss,flush=True); continue
    for a,b in edits: m=m.replace(a,b)
    open(T,'w').write(m)
    r=subprocess.run('cd apps/web && bunx vitest run src/app/trpc.test.ts src/app/response-free-errors.test.ts',shell=True,capture_output=True,text=True)
    t=subprocess.run('cd apps/web && bunx tsc --noEmit',shell=True,capture_output=True,text=True)
    open(T,'w').write(s)
    o=re.sub(r'\x1b\[[0-9;]*m','',r.stdout+r.stderr)
    fails=list(dict.fromkeys(re.findall(r'FAIL\s+(.{0,160})',o)))
    print(f'[{n}] test {r.returncode} tsc {t.returncode} {re.findall(r"Tests .*",o)}',flush=True)
    for x in fails[:6]: print('    ',x,flush=True)
    if n=='base' and r.returncode: print(o[-5000:])
