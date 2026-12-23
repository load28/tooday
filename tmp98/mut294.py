import subprocess
I='apps/bff/src/index.ts'; A='apps/bff/src/app.ts'
LINES=['  revocations: sync,\n','  logger,\n','  sseConnections,\n','  sseSlots,\n','  readiness,\n']
def tsc():
    r=subprocess.run('cd apps/bff && bun run typecheck',shell=True,capture_output=True,text=True)
    return r.returncode,' ## '.join(r.stdout.splitlines()[:2])[:260]
def drop(line):
    s=open(I).read(); at=s.index('const app = createApp({'); k=s.index(line,at); return s,s[:k]+s[k+len(line):]
import sys
mode=sys.argv[1]
print(mode,'기준',tsc(),flush=True)
for line in LINES:
    old,new=drop(line); open(I,'w').write(new); code,out=tsc()
    extra=''
    if mode=='main' and not code:
        r=subprocess.run('cd apps/bff && bun test src/index.test.ts',shell=True,capture_output=True,text=True); extra='index.test '+('실패' if r.returncode else '통과')
    open(I,'w').write(old)
    print(mode,'잡음' if code else '못 잡음',line.strip(),extra,out,flush=True)
if mode=='new':
    for f in ['logger: Logger','sseConnections: ConnectionLimiter','revocations: SessionRevocationBus;','sseSlots: SseSlotStore | null','readiness: Readiness']:
        s=open(A).read(); assert f in s; open(A,'w').write(s.replace(f,f.replace(':','?:',1),1)); code,out=tsc(); open(A,'w').write(s)
        print('new 다시 선택으로','잡음' if code else '못 잡음',f,out,flush=True)
