import subprocess
t='apps/web/src/app/session-cookies.test.ts';C='apps/web/src/app/session-cookies.ts';T='apps/web/src/app/trpc.ts'
s=open(t).read();line="  vi.stubGlobal('navigator', { locks: tabLocks() });\n";assert s.count(line)==1
mocked=s; real=s.replace(line,'')
keyed=s.replace("sent.push({\n","sent.push({\n      body: String((init.body as string) ?? ''),\n") if 0 else None
def run(name):
    p=subprocess.run('cd apps/web && NO_COLOR=1 bun run test src/app/session-cookies.test.ts --testTimeout 4000',shell=True,capture_output=True,text=True,timeout=120)
    bad=sorted({l.strip()[:200] for l in p.stdout.splitlines()+p.stderr.splitlines() if ' FAIL ' in l})
    print(f"## [real] {'통과' if p.returncode==0 else '실패'}: {name} | {len(bad)} | {' // '.join(bad[:3])}",flush=True)
M=[('바꾸지 않음',C,'cookies taken','cookies taken!'),
('누른 것만 다른 이름의 잠금',C,'request(COOKIE_LOCK_NAME, options','request(options.steal ? "other" : COOKIE_LOCK_NAME, options'),
('줄을 서되 잠겨 있으면 그냥 보냄',C,'holdCookies(work, {})','holdCookies(work, { ifAvailable: true })'),
('빼앗기만 하고 안 끊음',C,'    taken.abort();\n','')]
print(subprocess.run(['node','-e',"console.log(process.version, typeof navigator.locks?.request)"],capture_output=True,text=True).stdout)
open(t,'w').write(real)
for n,f,a,b in M:
    src=open(f).read();assert src.count(a)==1;open(f,'w').write(src.replace(a,b));run('Node의 navigator.locks로: '+n);open(f,'w').write(src)
