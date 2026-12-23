import re, subprocess, sys
A='apps/bff/src/modules/auth/'
W,R,S,M,U=A+'renew-session.ts',A+'adapters/redis.ts',A+'adapters/sql.ts',A+'adapters/memory.ts',A+'router.ts'
MUT=[
('find failure treated as unknown token',W,"await refreshTokens.findUnrotatedUserId(presented);","await refreshTokens.findUnrotatedUserId(presented).catch(() => null);"),
('refused rotate also revokes (kills grace session)',W,"  if (!rotated) return null;\n","  if (!rotated) {\n    await refreshTokens.revoke(presented);\n    return null;\n  }\n"),
('revoke not awaited',W,"  await refreshTokens.revoke(rotated.token);","  void refreshTokens.revoke(rotated.token);"),
('read before AND again after rotate',W,"  if (!rotated) return null;\n","  if (!rotated) return null;\n  await users.getSessionCutoff(rotated.userId);\n"),
]
CMD='cd apps/bff && rm -f src/modules/auth/lab-probe.test.ts && bun test src/modules/auth/renew-session.test.ts'
def run(label):
    r=subprocess.run(CMD,shell=True,capture_output=True,text=True)
    out=re.sub(r'\x1b\[[0-9;]*m','',r.stdout+r.stderr)
    fails=list(dict.fromkeys(re.findall(r'\(fail\)\s+(.{0,150})',out)))
    print(f"MUT [{'SURVIVED' if r.returncode==0 else 'caught'}] {label} {re.findall(r'^ *([0-9]+ (?:pass|skip|fail))$',out,re.M)} {fails[:3]}",flush=True)
    return r.returncode,out
for n,f,a,b in MUT:
    c=open(f).read().count(a); assert c==1,(n,c)
if '--check' in sys.argv: sys.exit()
shard,of=int(sys.argv[1]),int(sys.argv[2])
code,out=run('baseline')
if code: print(out[-5000:]); sys.exit(1)
for i,(n,f,a,b) in enumerate(MUT):
    if i%of!=shard: continue
    s=open(f).read(); open(f,'w').write(s.replace(a,b)); run(n); open(f,'w').write(s)
