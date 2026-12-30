import subprocess,sys
sys.path.insert(0,'tmp380')
mode,part=sys.argv[1],sys.argv[2]
k,n=map(int,part.split('/'))
T='cd apps/bff; NO_COLOR=1 bun test --bail src/platform/redis src/platform/sse-slots.test.ts src/platform/rate-limit src/modules/auth/session-cutoff-cache src/modules/auth/adapters src/modules/auth/refresh-token-store.test.ts src/modules/auth/session-cutoff-cache.test.ts'
if mode=='design':
    import design
    L=[]
    for name,f,old,new in design.MUTANTS:
        s=open(f).read(); assert old in s,name; L.append((name,f,s,s.replace(old,new)))
    T='cd apps/bff; O=$(../../node_modules/.bin/tsc --noEmit -p .); C=$?; echo "$O" | grep -E "error TS" | sed "s/^/(fail) tsc /"; [ $C = 0 ] && NO_COLOR=1 bun test src/modules/auth src/platform/redis src/platform/sse-slots.test.ts src/platform/rate-limit'
else:
    import gen_mut
    L=list(gen_mut.mutants())
    if k==0: f=L[0][1]; L.insert(0,('바꾸지 않음',f,L[0][2],L[0][2]))
caught=0;lived=0
for i,(name,f,src,new) in enumerate(L):
    if i%n!=k: continue
    open(f,'w').write(new)
    try: r=subprocess.run(['timeout','-k','5','200','bash','-c',T],capture_output=True,text=True,errors='replace')
    finally: open(f,'w').write(src)
    out=r.stdout+r.stderr
    bad=sorted({l.strip()[:140] for l in out.splitlines() if '(fail)' in l})
    ok=r.returncode!=0
    caught+=ok; lived+=not ok
    print(f"## {'잡음' if ok else '살아남음'}: {name} | {len(bad)} | {' // '.join(bad[:2])}",flush=True)
print(f'## 합계 {part}: 잡음 {caught} 살아남음 {lived}')
